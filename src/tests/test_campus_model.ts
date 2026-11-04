import assert from 'node:assert/strict';
import { test } from 'node:test';
import {readFileSync} from 'node:fs';
import {resolve} from 'node:path';
import {JSDOM} from 'jsdom';
import { buildingData, rooms, ROOT } from '../project.js';
import layout from '../map/campus-3d-layout.json' with {type:'json'};
import { buildingFocusPlace, campusPlaces, campusSelectionTarget, floorElevation, mapCenter, placeVisible, searchCampusPlaces } from '../domain/campus-model.js';
const places = campusPlaces(rooms,buildingData.regions,layout);

test('3D keeps inventory identities and registers N upstairs over its ground footprint',()=>{
  const canonical=structuredClone(rooms);
  assert.equal(places.filter(p=>p.kind==='room').length,rooms.length);
  for(const room of rooms){
    const place=places.find(p=>p.id===room.id)!;
    assert.equal(place.floor,room.floor??1);
    assert.equal(place.building,room.building);
    if(room.floor!==2)assert.deepEqual(place.polygons,[room.polygon]);
  }
  const n214=places.find(p=>p.label==='N214')!;
  const n114=places.find(p=>p.label==='N114')!;
  assert.ok(Math.hypot(n214.point[0]-n114.point[0],n214.point[1]-n114.point[1])<10);
  assert.equal(n214.floor,2);
  assert.equal(n214.id,'R148');
  assert.deepEqual(places.find(p=>p.id==='building-N')!.polygons,buildingData.regions.N.polygons.slice(0,3));
  assert.deepEqual(rooms,canonical,'presentation registration must not mutate 2D coordinates');
  for(const upstairs of places.filter(p=>p.kind==='room'&&p.floor===2&&p.building==='N')){
    const downstairs=places.find(p=>p.label===upstairs.label.replace('N2','N1'))!;
    assert.ok(Math.hypot(upstairs.point[0]-downstairs.point[0],upstairs.point[1]-downstairs.point[1])<17,upstairs.label);
  }
});

test('P upstairs remains searchable and is placed above P instead of its printed inset',()=>{
  const labels=['P201','P205','P209','P231','P233','P238'];
  assert.deepEqual(places.filter(p=>p.kind==='room'&&p.building==='P'&&p.floor===2).map(p=>p.label),labels);
  for(const label of labels){
    const place=searchCampusPlaces(places,label)[0];
    assert.equal(place.floor,2);
    assert.equal(place.building,'P');
    assert.equal(searchCampusPlaces(places,label.slice(1))[0].id,place.id);
    assert.ok(place.polygons[0].every(([x,y])=>x>=746&&x<=846&&y>=626&&y<=799));
    assert.equal(placeVisible(place,'1'),false);
  }
  assert.equal(searchCampusPlaces(places,'P 2F')[0].id,'floor-P-2');
  assert.equal(searchCampusPlaces(places,'P')[0].id,'building-P');
});

test('3D location search preserves room aliases, ambiguous matches and athletic exclusions',()=>{
  assert.equal(searchCampusPlaces(places,' n-214 ')[0].id,'R148');
  assert.equal(searchCampusPlaces(places,'H-03')[0].label,'H3');
  assert.equal(searchCampusPlaces(places,'R069')[0].id,'R068');
  assert.equal(searchCampusPlaces(places,'Bow Gym')[0].id,'building-BG');
  assert.equal(searchCampusPlaces(places,'Titan Plaza')[0].kind,'zone');
  assert.equal(searchCampusPlaces(places,'TG')[0].label,'Titan Gym');
  assert.equal(places.filter(p=>p.kind==='room'&&p.building==='BG').length,3);
  assert.equal(places.filter(p=>p.kind==='room'&&p.building==='TG').length,0);
  assert.equal(searchCampusPlaces(places,'no-such-place').length,0);
});

test('floor filtering and stacked heights expose the selected room on its actual floor',()=>{
  const room=places.find(p=>p.label==='N214')!;
  assert.equal(placeVisible(room,'1'),false);
  assert.equal(placeVisible(room,'2'),true);
  assert.equal(placeVisible(room,'all'),true);
  assert.equal(floorElevation(1,true),0);
  assert.equal(floorElevation(2,false),40);
  assert.equal(floorElevation(2,true),160);
  assert.deepEqual(mapCenter(room.polygons),room.point);
});

test('classroom camera feedback frames the containing building on the selected floor',()=>{
  for(const [label,id] of [['H3','building-H'],['N214','floor-N-2'],['P233','floor-P-2']]){
    const room=searchCampusPlaces(places,label)[0];
    const focus=buildingFocusPlace(places,room);
    assert.equal(focus.id,id);
    assert.equal(focus.kind,'building');
    assert.equal(focus.floor,room.floor);
    assert.notDeepEqual(focus.point,room.point);
  }
  const quad=searchCampusPlaces(places,'Senior Quad')[0];
  assert.equal(buildingFocusPlace(places,quad),quad);
});

test('room and whole-building choices select different highlight targets',()=>{
  for(const [label,id] of [['H3','R049'],['N214','R148'],['P233','R164']]){
    const room=searchCampusPlaces(places,label)[0];
    const building=buildingFocusPlace(places,room);
    assert.equal(campusSelectionTarget(room),id);
    assert.equal(campusSelectionTarget(building),`building-${room.building}`);
    assert.notEqual(campusSelectionTarget(room),campusSelectionTarget(building));
  }
  assert.equal(campusSelectionTarget(searchCampusPlaces(places,'Senior Quad')[0]),undefined);
});

test('Senior Quad and its red corridor endpoint sit between E and P in both views',()=>{
  const quad=places.find(place=>place.id==='senior-quad')!;
  const e=places.find(place=>place.id==='building-E')!.polygons.flat();
  const p=places.find(place=>place.id==='building-P')!.polygons.flat();
  assert.ok(quad.point[0]>Math.max(...e.map(point=>point[0])));
  assert.ok(quad.point[0]<Math.min(...p.map(point=>point[0])));
  assert.ok(quad.point[1]>Math.min(...e.map(point=>point[1])));
  assert.ok(quad.point[1]<Math.max(...e.map(point=>point[1])));
  const document=new JSDOM(readFileSync(resolve(ROOT,'src/map/evacuation-zones-overlay.svg'),'utf8'),{contentType:'image/svg+xml'}).window.document;
  const marker=document.querySelector('#senior-label circle')!;
  const x=Number(marker.getAttribute('cx')),y=Number(marker.getAttribute('cy'));
  const scale=document.getElementById('corridors')!.getAttribute('transform')!.match(/[\d.]+/g)!.map(Number);
  assert.ok(Math.hypot(x*scale[0]-quad.point[0],y*scale[1]-quad.point[1])<2);
  const endpoint=document.getElementById('red-senior-quad')!.getAttribute('d')!.match(/[\d.]+/g)!.map(Number).slice(-2);
  assert.deepEqual(endpoint,[x,y]);
});
