import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { SVGLoader } from 'three/addons/loaders/SVGLoader.js';
import overlay from '../../../../src/map/evacuation-zones-overlay.svg?raw';
import { buildingFocusPlace, campusSelectionTarget, floorElevation, placeVisible, type CampusLayout, type CampusPlace, type FloorMode, type MapPoint } from '../../../../src/domain/campus-model.js';
import modelConfig from '../../../../src/map/campus-building-models.json' with {type: "json"};
import { validateBuildingModels, validateSelfContainedGlb, type BuildingModelConfig } from '../../../../src/domain/campus-model-assets.js';
import { routeRibbonGeometry } from './route-ribbon.js';
import {createSelectionHighlighter} from './selection-highlight.js';
import { scheduleRoomStrips, type CampusScheduleEntry } from '../../../../src/domain/campus-schedule.js';
import { siteUrl } from '../pages/site-data.js';

export interface CampusScene {
  setLayers(floor: FloorMode, exploded: boolean): void;
  select(place: CampusPlace): void;
  view(mode: 'overview' | 'top' | 'upper'): void;
  zoom(factor: number): void;
  rotate(angle: number): void;
  dispose(): void;
}
const WIDTH = 2448, HEIGHT = 1584;
const world = (point: MapPoint, elevation = 0) => new THREE.Vector3(point[0] - WIDTH / 2, elevation, point[1] - HEIGHT / 2);
function disposeObject(root: THREE.Object3D) {
  const geometries=new Set<THREE.BufferGeometry>(), materials=new Set<THREE.Material>(), textures=new Set<THREE.Texture>();
  root.traverse(object=>{if(object instanceof THREE.Mesh||object instanceof THREE.LineSegments){geometries.add(object.geometry);for(const material of Array.isArray(object.material)?object.material:[object.material])materials.add(material);}});
  for(const material of materials)for(const value of Object.values(material))if(value instanceof THREE.Texture)textures.add(value);
  geometries.forEach(geometry=>geometry.dispose());materials.forEach(material=>material.dispose());textures.forEach(texture=>{
    const bitmap=texture.source.data;
    if(typeof ImageBitmap!=='undefined'&&bitmap instanceof ImageBitmap)bitmap.close();
    texture.dispose();
  });
}

/** Schematic floor solids; canonical room coordinates and IDs stay unchanged. */
export function createCampusScene(host: HTMLElement, places: CampusPlace[], layout: CampusLayout, onSelect: (place: CampusPlace) => void, onModelError: (message:string)=>void = ()=>{}, options: {evacuation?: boolean; schedule?: CampusScheduleEntry[]} = {}): CampusScene {
  const showEvacuation = options.evacuation !== false;
  const schedule = options.schedule ?? [];
  const renderer = new THREE.WebGLRenderer({antialias: true, alpha: false});
  renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 2));
  renderer.outputColorSpace = THREE.SRGBColorSpace;
  renderer.setClearColor('#edf2f5');
  renderer.domElement.tabIndex = 0;
  renderer.domElement.setAttribute('aria-label', '3D campus. Drag to orbit, right-drag to pan, scroll to zoom. Arrow keys pan; plus and minus zoom.');
  renderer.domElement.setAttribute('role', 'application');
  host.append(renderer.domElement);
  const labelLayer = document.createElement('div');
  labelLayer.className = 'campus-label-layer';
  host.append(labelLayer);
  const scene = new THREE.Scene();
  const camera = new THREE.PerspectiveCamera(36, 1, 1, 12000);
  const controls = new OrbitControls(camera, renderer.domElement);
  controls.minDistance = 100;
  controls.maxDistance = 10000;
  controls.maxPolarAngle = Math.PI / 2 - 0.04;
  controls.minPolarAngle = 0.015;
  controls.screenSpacePanning = false;
  controls.listenToKeyEvents(renderer.domElement);
  scene.add(new THREE.HemisphereLight('#ffffff', '#a2aeba', 2.6));
  const light = new THREE.DirectionalLight('#ffffff', 2.4);
  light.position.set(-700, 1800, -500);
  scene.add(light);
  const floorGroups = new Map<number, THREE.Group>();
  for (const floor of [1,2]) {const group = new THREE.Group(); scene.add(group); floorGroups.set(floor, group);}
  const buildingGroups=new Map<string,THREE.Group>();
  const selectionHighlight=createSelectionHighlighter();
  const buildingGroup=(building:string,floor:number)=>{
    const key=`${building}:${floor}`;
    let group=buildingGroups.get(key);
    if(!group){group=new THREE.Group();group.name=`schematic-${key}`;floorGroups.get(floor)!.add(group);buildingGroups.set(key,group);selectionHighlight.register(`building-${building}`,group);}
    return group;
  };
  const models=(modelConfig as BuildingModelConfig).models;
  validateBuildingModels(models,new Set(places.filter(place=>place.kind==='building').map(place=>`${place.building}:${place.floor}`)));
  const selectable: THREE.Object3D[] = [];
  const textures: THREE.Texture[] = [];
  const modelRequests: AbortController[]=[];
  let disposed = false, frame = 0, floorMode: FloorMode = 'all', exploded = true, selected: CampusPlace | undefined;
  let transition: {fromPosition: THREE.Vector3; fromTarget: THREE.Vector3; toPosition: THREE.Vector3; toTarget: THREE.Vector3; start: number} | undefined;
  const reducedMotion = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
  const invalidate = () => { if (!disposed && !frame) frame = requestAnimationFrame(render); };

  function solid(polygon: MapPoint[], height: number, topColor: string, sideColor: string, parent: THREE.Object3D, elevation = 0, place?: CampusPlace) {
    const shape = new THREE.Shape(polygon.map(([x,y]) => new THREE.Vector2(x - WIDTH / 2, HEIGHT / 2 - y)));
    const geometry = new THREE.ExtrudeGeometry(shape, {depth: height, bevelEnabled: false});
    geometry.rotateX(-Math.PI / 2);
    const mesh = new THREE.Mesh(geometry, [new THREE.MeshStandardMaterial({color: topColor, roughness: 0.85}), new THREE.MeshStandardMaterial({color: sideColor, roughness: 0.95})]);
    mesh.position.y = elevation;
    parent.add(mesh);
    const edges = new THREE.LineSegments(new THREE.EdgesGeometry(geometry, 35), new THREE.LineBasicMaterial({color: '#789099', transparent: true, opacity: 0.35}));
    mesh.add(edges);
    if (place) {mesh.userData.placeId = place.id; selectable.push(mesh);}
    return mesh;
  }
  const board = new THREE.Mesh(new THREE.BoxGeometry(WIDTH, 14, HEIGHT), new THREE.MeshStandardMaterial({color: '#ccd7df', roughness: 1}));
  board.position.y = -10;
  scene.add(board);
  const groundMaterial = new THREE.MeshStandardMaterial({color: '#ffffff', roughness: 1});
  const ground = new THREE.Mesh(new THREE.PlaneGeometry(WIDTH, HEIGHT), groundMaterial);
  ground.rotation.x = -Math.PI / 2;
  ground.position.y = -2;
  scene.add(ground);
  const groundTexture = new THREE.TextureLoader().load(siteUrl('/campus-ground.webp'), texture => {
    if (disposed) {texture.dispose(); return;}
    texture.colorSpace = THREE.SRGBColorSpace;
    texture.anisotropy = Math.min(8, renderer.capabilities.getMaxAnisotropy());
    groundMaterial.map = texture; groundMaterial.needsUpdate = true; invalidate();
  });
  textures.push(groundTexture);
  for (const place of places.filter(p => p.kind === 'building'&&p.floor===1)) {
    const group=buildingGroup(place.building!,1);
    for (const polygon of place.polygons) solid(polygon, 6, '#dce5e7', '#bbc9cd', group, 0, place);
    // Full shells for non-classroom spaces, retaining their existing exclusions.
    if (['TG','BG','LIBRARY','S','A','D'].includes(place.building ?? '')) {
      for (const polygon of place.polygons) solid(polygon, place.building === 'TG' || place.building === 'BG' ? 43 : 25, '#d6e1e5', '#eef1ec', group, 6, place);
    }
  }
  for (const room of places.filter(p => p.kind === 'room')) {
    const colors = schedule.filter(entry => entry.roomId === room.id).map(entry => entry.color);
    for (const polygon of room.polygons) {
      const parts = colors.length ? scheduleRoomStrips(polygon, colors) : [{polygon, color: room.floor === 2 ? '#86b4c9' : '#b4ced5'}];
      for (const part of parts) {
        const side = colors.length ? new THREE.Color(part.color).multiplyScalar(0.8).getStyle() : '#f3f1e8';
        const mesh = solid(part.polygon, 25, part.color, side, buildingGroup(room.building!,room.floor), 7, room);
        selectionHighlight.register(room.id, mesh);
      }
    }
  }
  // Each upper plate uses its physical footprint, never a printed inset.
  for(const place of places.filter(place=>place.kind==='building'&&place.floor===2)){
    for (const polygon of place.polygons) solid(polygon, 5, '#cadce3', '#8babb9', buildingGroup(place.building!,2), 0);
  }
  // Architectural assets are independent of ground, room targeting and routes.
  // Replace a schematic floor only after its configured GLB has loaded.
  if(models.length)void import('three/addons/loaders/GLTFLoader.js').then(({GLTFLoader})=>{
    if(disposed)return;
    const loader=new GLTFLoader();
    return Promise.all(models.map(async asset=>{
      const controller=new AbortController();modelRequests.push(controller);
      try {
        const response=await fetch(siteUrl(`/models/${asset.file}`),{credentials:'omit',signal:controller.signal});
        if(!response.ok)throw new Error('Building model unavailable');
        const bytes=await response.arrayBuffer();validateSelfContainedGlb(new Uint8Array(bytes));
        const {scene:model}=await loader.parseAsync(bytes,'');
        if(disposed){disposeObject(model);return;}
        const place=places.find(place=>place.kind==='building'&&place.building===asset.building&&place.floor===asset.floor)!;
        const group=new THREE.Group();group.name=`architectural-${asset.building}:${asset.floor}`;
        group.position.copy(world(asset.anchor,asset.elevation));group.rotation.y=THREE.MathUtils.degToRad(asset.rotationYDegrees);group.scale.setScalar(asset.scale);group.add(model);
        model.traverse(object=>{if(object instanceof THREE.Mesh){object.userData.placeId=place.id;selectable.push(object);}});
        floorGroups.get(asset.floor)!.add(group);
        selectionHighlight.register(`building-${asset.building}`,group);
        buildingGroup(asset.building,asset.floor).visible=false;invalidate();
      } catch {if(!disposed)onModelError(`${asset.building} ${asset.floor}F model unavailable; showing the schematic building.`);}
    }));
  }).catch(()=>{if(!disposed)onModelError('Detailed building models are unavailable; showing schematic buildings.');});
  solid(layout.pool as MapPoint[], 1, '#bedee7', '#bedee7', scene, 0);
  for (const triangle of layout.canopies) {
    const shape = new THREE.Shape(triangle.map(([x,y]) => new THREE.Vector2(x - WIDTH/2, HEIGHT/2 - y)));
    const mesh = new THREE.Mesh(new THREE.ShapeGeometry(shape), new THREE.MeshStandardMaterial({color: '#e5e2d8', side: THREE.DoubleSide}));
    mesh.rotation.x = -Math.PI/2; mesh.position.y = 25; scene.add(mesh);
    const center = world([triangle.reduce((s,p)=>s+p[0],0)/3, triangle.reduce((s,p)=>s+p[1],0)/3], 12);
    const post = new THREE.Mesh(new THREE.CylinderGeometry(1.3,1.3,24,6), new THREE.MeshStandardMaterial({color: '#89959a'})); post.position.copy(center); scene.add(post);
  }
  // Parse the same corridor paths and transform as the downloadable 2D map.
  if (showEvacuation) {
  const svgDocument = new DOMParser().parseFromString(overlay, 'image/svg+xml');
  const corridors = svgDocument.getElementById('corridors');
  if (!corridors) throw new Error('The reference corridor layer is missing.');
  const routes = new SVGLoader().parse(`<svg xmlns="http://www.w3.org/2000/svg">${corridors.outerHTML}</svg>`);
  for (const path of routes.paths) {
    const color = (path.userData?.style as {stroke?: string} | undefined)?.stroke ?? '#272c35';
    for (const line of path.subPaths) {
      const points = line.getPoints(80).map(point=>[point.x,point.y] as MapPoint);
      const base=new THREE.Mesh(routeRibbonGeometry(points,16,2,1),new THREE.MeshStandardMaterial({color:'#ffffff',roughness:0.85}));
      const ribbon=new THREE.Mesh(routeRibbonGeometry(points,10,11,3),new THREE.MeshStandardMaterial({color,roughness:0.72}));
      base.name='route-base';ribbon.name=`route-${(path.userData?.node as Element|undefined)?.id??color}`;scene.add(base,ribbon);
    }
  }
  }
  const labels = places.map(place => {
    const button = document.createElementNS('http://www.w3.org/1999/xhtml', 'button') as HTMLButtonElement;
    button.type = 'button';
    button.className = `campus-label campus-label-${place.kind}`;
    button.textContent = place.kind === 'building' ? (place.floor===2?`${place.building} · 2F`:place.building === 'BG' || place.building === 'TG' || place.building === 'LIBRARY' ? place.label : place.building!) : place.label;
    if(place.kind==='building'&&place.floor===2)button.classList.add('campus-floor-label');
    button.setAttribute('aria-label', `Locate ${place.label}, ${place.detail}`);
    if (place.color) button.style.setProperty('--place-color', place.color);
    const periods = schedule.filter(entry => entry.roomId === place.id);
    if (periods.length) {
      button.textContent = `${periods.map(entry => entry.name).join(' / ')} · ${place.label}`;
      button.classList.add('campus-label-schedule');
      button.style.setProperty('--period-color', periods[0].color);
    }
    button.addEventListener('click', () => onSelect(place));
    labelLayer.append(button);
    return {place, button};
  });
  // Explicit route label remains legible at the whole-campus scale.
  const routeLabel = document.createElementNS('http://www.w3.org/1999/xhtml', 'span') as HTMLElement;
  routeLabel.className = 'campus-label campus-route-label';
  routeLabel.textContent = 'J / N → Football Field'; labelLayer.append(routeLabel);

  function projectLabel(element: HTMLElement, point: THREE.Vector3, show: boolean) {
    const position = point.project(camera);
    const visible = show && position.z < 1 && position.z > -1 && Math.abs(position.x) < 0.97 && Math.abs(position.y) < 0.96;
    element.hidden = !visible;
    if (visible) element.style.transform = `translate(${(position.x+1)*host.clientWidth/2}px,${(1-position.y)*host.clientHeight/2}px) translate(-50%,-50%)`;
  }
  function render() {
    frame = 0;
    if (disposed) return;
    if (transition) {
      const elapsed = Math.min(1, (performance.now() - transition.start)/650);
      const t = 1 - Math.pow(1-elapsed,3);
      camera.position.lerpVectors(transition.fromPosition, transition.toPosition,t);
      controls.target.lerpVectors(transition.fromTarget,transition.toTarget,t);
      controls.update();
      if (elapsed === 1) transition=undefined; else invalidate();
    }
    renderer.render(scene,camera);
    const close = camera.position.distanceTo(controls.target) < 1050;
    for (const {place,button} of labels) {
      const scheduled = schedule.some(entry => entry.roomId === place.id);
      const show = placeVisible(place, floorMode) && (showEvacuation || place.kind !== 'zone' || place.id === selected?.id)
        && (place.kind !== 'room' || (close && (scheduled || place.building === selected?.building || (floorMode === '2' && place.floor === 2))));
      const buildingSelected=place.kind==='building'&&selected?.kind==='building'&&place.building===selected.building;
      button.classList.toggle('is-selected',buildingSelected||(place.kind!=='building'&&place.id===selected?.id));
      if(place.kind==='building') {
        const named=close||['BG','TG','LIBRARY'].includes(place.building!);
        const text=named?place.label:place.floor===2?`${place.building} · 2F`:place.building!;
        if(button.textContent!==text)button.textContent=text;
      }
      projectLabel(button, world(place.point, floorElevation(place.floor,exploded)+(place.kind==='room'?43:place.kind==='building'?75:22)), show);
    }
    // Both the room and whole-building labels must remain independently clickable.
    const buildingRects=new Map<string,DOMRect>();
    const occupied: Array<{left:number;right:number;top:number;bottom:number}> = [];
    for(const {place,button} of labels)if(place.kind!=='room'&&!button.hidden){
      const rect = button.getBoundingClientRect();
      occupied.push(rect);
      if(place.kind==='building')buildingRects.set(`${place.building}:${place.floor}`,rect);
    }
    const hostRect=host.getBoundingClientRect();
    for(const {place,button} of labels){
      if(place.kind!=='room'||button.hidden)continue;
      if(schedule.some(entry=>entry.roomId===place.id)){
        const rect=button.getBoundingClientRect();
        const offsets=[0,...Array.from({length:12},(_,index)=>[(index+1)*18,-(index+1)*18]).flat()];
        const offset=offsets.find(dy=>rect.top+dy>hostRect.top+12&&rect.bottom+dy<hostRect.bottom-12
          &&occupied.every(other=>rect.right+5<=other.left||rect.left-5>=other.right||rect.bottom+dy+5<=other.top||rect.top+dy-5>=other.bottom))??0;
        button.style.transform+=` translateY(${offset}px)`;
        occupied.push({left:rect.left,right:rect.right,top:rect.top+offset,bottom:rect.bottom+offset});
        continue;
      }
      const building=buildingRects.get(`${place.building}:${place.floor}`);
      if(!building)continue;
      const room=button.getBoundingClientRect();
      if(room.right<=building.left||room.left>=building.right||room.bottom<=building.top||room.top>=building.bottom)continue;
      const down=building.bottom-room.top+6;
      const offset=room.bottom+down<hostRect.bottom-6?down:building.top-room.bottom-6;
      button.style.transform+=` translateY(${offset}px)`;
    }
    projectLabel(routeLabel, world([920,245],24), showEvacuation && floorMode!=='2');
  }
  function resize() {
    const width=host.clientWidth, height=host.clientHeight;
    if (!width || !height) return;
    camera.aspect=width/height; camera.updateProjectionMatrix(); renderer.setSize(width,height); invalidate();
  }
  const observer = new ResizeObserver(resize); observer.observe(host);
  controls.addEventListener('change',invalidate);
  const cancelTransition=()=>{transition=undefined;}; controls.addEventListener('start',cancelTransition);
  const raycaster=new THREE.Raycaster(); const pointer = new THREE.Vector2(); let down: [number,number] | undefined;
  const pointerDown=(event:PointerEvent)=>{down=[event.clientX,event.clientY];};
  const pointerUp=(event:PointerEvent)=>{
    if (!down || Math.hypot(event.clientX-down[0],event.clientY-down[1])>6 || event.button!==0) return;
    const rect=renderer.domElement.getBoundingClientRect(); pointer.set((event.clientX-rect.left)/rect.width*2-1,-(event.clientY-rect.top)/rect.height*2+1);
    raycaster.setFromCamera(pointer,camera);
    const visible=(object:THREE.Object3D):boolean=>object.visible&&(!object.parent||visible(object.parent));
    const hit=raycaster.intersectObjects(selectable,false).find(hit=>visible(hit.object));
    const place=places.find(place=>place.id===hit?.object.userData.placeId); if (place) onSelect(place);
  };
  renderer.domElement.addEventListener('pointerdown',pointerDown);renderer.domElement.addEventListener('pointerup',pointerUp);
  const keyDown=(event:KeyboardEvent)=>{
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    if (['+','=','-','Home','0'].includes(event.key)) {event.preventDefault(); if(event.key==='Home'||event.key==='0')api.view('overview');else api.zoom(event.key==='-'?1.2:0.8);}
  };
  renderer.domElement.addEventListener('keydown',keyDown);
  function fly(target: THREE.Vector3, position: THREE.Vector3) {
    if (reducedMotion) {controls.target.copy(target);camera.position.copy(position);controls.update();invalidate();return;}
    transition={fromPosition:camera.position.clone(),fromTarget:controls.target.clone(),toPosition:position,toTarget:target,start:performance.now()};invalidate();
  }
  const api: CampusScene = {
    setLayers(floor, separate) {
      floorMode=floor; exploded=separate;
      for (const [number,group] of floorGroups) {group.position.y=floorElevation(number,exploded);group.visible=floor==='all'||number===Number(floor);}
      invalidate();
    },
    select(place) {
      selected=place;
      selectionHighlight.select(campusSelectionTarget(place));
      const focused=buildingFocusPlace(places,place);
      const target=world(focused.point, floorElevation(focused.floor,exploded));
      const points=focused.polygons.flat();
      const xs=points.map(point=>point[0]),ys=points.map(point=>point[1]);
      const span=points.length?Math.max((Math.max(...xs)-Math.min(...xs))/camera.aspect,Math.max(...ys)-Math.min(...ys)):0;
      const distance=place.kind==='zone'?650:Math.max(550,span/2/Math.tan(THREE.MathUtils.degToRad(18))*1.45);
      const direction=camera.position.clone().sub(controls.target).normalize();
      if(direction.y<0.35)direction.y=0.8;
      fly(target,target.clone().add(direction.normalize().multiplyScalar(distance)));
    },
    view(mode) {
      const target=mode==='upper'?world([1100,550],floorElevation(2,exploded)):new THREE.Vector3(0,0,0);
      const span=mode==='upper'?1000:WIDTH;
      const distance=Math.max(mode==='upper'?1500:3100, span/(2*Math.tan(THREE.MathUtils.degToRad(18))*camera.aspect)*1.1);
      fly(target,target.clone().add(mode==='top'?new THREE.Vector3(0,distance,1):new THREE.Vector3(350,distance*0.76,distance*0.66)));
    },
    zoom(factor) {transition=undefined;camera.position.sub(controls.target).multiplyScalar(factor).add(controls.target);controls.update();invalidate();},
    rotate(angle) {transition=undefined;camera.position.sub(controls.target).applyAxisAngle(new THREE.Vector3(0,1,0),angle).add(controls.target);controls.update();invalidate();},
    dispose() {
      disposed=true; cancelAnimationFrame(frame);observer.disconnect();controls.dispose();
      modelRequests.forEach(controller=>controller.abort());
      selectionHighlight.clear();
      renderer.domElement.removeEventListener('pointerdown',pointerDown);renderer.domElement.removeEventListener('pointerup',pointerUp);renderer.domElement.removeEventListener('keydown',keyDown);
      disposeObject(scene);textures.forEach(texture=>texture.dispose());
      renderer.dispose();renderer.forceContextLoss();renderer.domElement.remove();labelLayer.remove();
    },
  };
  controls.target.set(0,0,0);resize();
  const initialDistance=Math.max(3100,WIDTH/(2*Math.tan(THREE.MathUtils.degToRad(18))*camera.aspect)*1.1);
  camera.position.set(350,initialDistance*0.76,initialDistance*0.66);controls.update();api.setLayers('all',true);
  return api;
}
