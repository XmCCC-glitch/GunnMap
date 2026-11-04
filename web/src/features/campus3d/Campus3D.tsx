import { useEffect, useMemo, useRef, useState } from 'react';
import roomData from '../../../../src/data/room_regions.json' with {type: "json"};
import buildingData from '../../../../src/data/building_regions.json' with {type: "json"};
import layoutData from '../../../../src/map/campus-3d-layout.json' with {type: "json"};
import { campusPlaces, searchCampusPlaces, type CampusLayout, type CampusPlace, type CampusRoom, type FloorMode, type MapPoint } from '../../../../src/domain/campus-model.js';
import type { CampusScene } from './campus-scene.js';
import type { CampusScheduleEntry } from '../../../../src/domain/campus-schedule.js';

const layout = layoutData as CampusLayout;
const places = campusPlaces(roomData.rooms as CampusRoom[], buildingData.regions as unknown as Record<string, {polygons: MapPoint[][]; aliases?: string[]}>, layout);

const emptySchedule: CampusScheduleEntry[] = [];

export function Campus3D({focusRoomId, onOpen2D, mode = 'evacuation', schedule = emptySchedule}: {focusRoomId?: string; onOpen2D: () => void; mode?: 'evacuation' | 'schedule'; schedule?: CampusScheduleEntry[]}) {
  const host = useRef<HTMLDivElement>(null);
  const scene = useRef<CampusScene | null>(null);
  const selectCallback = useRef<(place: CampusPlace) => void>(()=>{});
  const [ready, setReady] = useState(false);
  const [error, setError] = useState('');
  const [modelMessage, setModelMessage] = useState('');
  const [floor, setFloor] = useState<FloorMode>('all');
  const [exploded, setExploded] = useState(true);
  const [query, setQuery] = useState('');
  const [searchOpen, setSearchOpen] = useState(false);
  const [selected, setSelected] = useState<CampusPlace | null>(null);
  const [selectionVersion, setSelectionVersion] = useState(0);
  const [searchMessage, setSearchMessage] = useState('');
  const [view, setView] = useState('Orbit');
  const results = useMemo(()=>searchCampusPlaces(places, query),[query]);
  const selectPlace = (place: CampusPlace) => {
    setSelected(place); setQuery(place.label);setSearchOpen(false);setSearchMessage('');
    setSelectionVersion(version=>version+1);
    setFloor(place.kind==='room'||place.floor===2?String(place.floor) as FloorMode:'all');
    setView('Focused');
  };
  selectCallback.current=selectPlace;
  useEffect(()=>{
    let current=true;
    setReady(false);setError('');
    void import('./campus-scene.js').then(({createCampusScene})=>{
      if(!current||!host.current)return;
      scene.current=createCampusScene(host.current,places,layout,place=>selectCallback.current(place),setModelMessage,{evacuation:mode==='evacuation',schedule});
      setReady(true);
    }).catch(()=>{if(current)setError('3D could not start in this browser. Open the 2D map to view the campus.');});
    return ()=>{current=false;scene.current?.dispose();scene.current=null;};
  },[mode,schedule]);
  useEffect(()=>{scene.current?.setLayers(floor,exploded);},[floor,exploded,ready]);
  useEffect(()=>{if(selected&&ready)scene.current?.select(selected);},[selected,selectionVersion,ready]);
  useEffect(()=>{
    if(focusRoomId){const place=places.find(p=>p.id===focusRoomId);if(place)selectCallback.current(place);}
  },[focusRoomId]);
  const reset=(mode:'overview'|'top')=>{scene.current?.view(mode);setView(mode==='top'?'Top view':'Orbit');};
  return <section className="campus3d" aria-label="Interactive 3D campus map">
    <div className="campus3d-toolbar">
      <form className="campus3d-search" role="search" onSubmit={event=>{
        event.preventDefault();
        if(results.length===1){selectPlace(results[0]);return;}
        setSearchOpen(true);setSearchMessage(results.length?'Choose a location below.':'No matching location. Try N214, Bow Gym or Titan Plaza.');
      }}>
        <label className="sr-only" htmlFor="campus3d-search">Locate a room, building or quad</label>
        <div className="campus3d-search-row">
          <span aria-hidden="true">⌕</span>
          <input id="campus3d-search" type="search" placeholder="Find a room, building or quad…" value={query} autoComplete="off" aria-controls="campus3d-results" aria-expanded={searchOpen&&!!query}
            onFocus={()=>setSearchOpen(true)} onChange={event=>{setQuery(event.target.value);setSearchOpen(true);setSearchMessage('');}}
            onKeyDown={event=>{if(event.key==='Escape')setSearchOpen(false);}} />
          <button type="submit" disabled={!ready}>Locate</button>
        </div>
        {searchOpen&&query&&<ul id="campus3d-results" className="campus3d-results" aria-label="Matching locations">
          {results.map(place=><li key={place.id}><button type="button" onClick={()=>selectPlace(place)}><strong>{place.label}</strong><small>{place.detail}</small></button></li>)}
          {!results.length&&<li className="campus3d-no-results">No matching location</li>}
        </ul>}
      </form>
      <div className="campus3d-view-switch" role="group" aria-label="Camera presets">
        <button type="button" onClick={()=>reset('overview')} disabled={!ready}>Isometric</button>
        <button type="button" onClick={()=>reset('top')} disabled={!ready}>Top view</button>
        <button type="button" onClick={onOpen2D}>2D map</button>
      </div>
    </div>
    <div className="campus3d-viewport" data-floor={floor} data-view={view} data-focus={selected?.id??''}>
      <div className="campus3d-canvas" ref={host} />
      {!ready&&!error&&<div className="campus3d-loading" role="status">Building the 3D campus…</div>}
      {error&&<div className="campus3d-loading" role="alert"><p>{error}</p><button type="button" onClick={onOpen2D}>Open 2D map</button></div>}
      <div className="campus3d-caption"><span className="campus3d-live-dot"/> GUNN CAMPUS <small>3D / {view.toUpperCase()}</small></div>
      <div className="campus3d-floor-rail" role="group" aria-label="Select floor">
        <span>FLOORS</span>
        {([['all','All'],['2','2F'],['1','1F']] as const).map(([value,label])=><button type="button" key={value} aria-pressed={floor===value} disabled={!ready} onClick={()=>{setFloor(value);if(value==='2'){scene.current?.view('upper');setView('2F');}}}>{label}</button>)}
      </div>
      <div className="campus3d-navigation" role="group" aria-label="3D camera controls">
        <button type="button" aria-label="Zoom in on 3D map" onClick={()=>scene.current?.zoom(0.8)} disabled={!ready}>+</button>
        <button type="button" aria-label="Zoom out on 3D map" onClick={()=>scene.current?.zoom(1.25)} disabled={!ready}>−</button>
        <button type="button" aria-label="Rotate map left" onClick={()=>{scene.current?.rotate(-Math.PI/6);setView('Orbit');}} disabled={!ready}>↶</button>
        <button type="button" aria-label="Rotate map right" onClick={()=>{scene.current?.rotate(Math.PI/6);setView('Orbit');}} disabled={!ready}>↷</button>
      </div>
      <label className="campus3d-explode"><input type="checkbox" checked={exploded} onChange={event=>setExploded(event.target.checked)} disabled={!ready}/> Separate floors</label>
      {selected&&<div className="campus3d-selection" role="status">
        <div><strong>{selected.label}</strong><small>{selected.detail}</small></div>
        <button type="button" aria-label={`Focus on ${selected.label} again`} onClick={()=>selectPlace(selected)}>↗</button>
      </div>}
    </div>
    <div className="campus3d-footer">
      {mode === 'evacuation' && <div className="campus3d-zones" aria-label="Locate assembly areas">
        {places.filter(place=>place.kind==='zone').map((zone,index)=><button key={zone.id} type="button" onClick={()=>selectPlace(zone)} disabled={!ready}><i style={{backgroundColor:zone.color}}/>{index+1}. {zone.label}</button>)}
      </div>}
      {mode === 'schedule' && <div className="campus3d-schedule" aria-label="Your schedule rooms in 3D">
        {schedule.map((entry,index) => {
          const room = places.find(place => place.id === entry.roomId);
          return room && <button key={`${entry.name}-${index}`} type="button" disabled={!ready} aria-label={`Locate ${entry.name}, ${room.label}, ${room.floor}F`} onClick={() => selectPlace(room)}>
            <i style={{backgroundColor:entry.color}}/><strong>{entry.name}</strong><span>{room.label}</span><small>{room.floor}F</small>
          </button>;
        })}
      </div>}
      <p className="campus3d-help">Drag to orbit · Right-drag / two fingers to pan · Scroll / pinch to zoom</p>
      <p className="campus3d-note">Schematic floor heights. N and P 2F are registered above their ground floors. {mode === 'evacuation' ? 'Reference corridors; follow school staff directions.' : 'Period colors mark your classrooms. Repeated rooms show every period color. Select a room or a whole building to focus.'}</p>
      {modelMessage&&<p role="status">{modelMessage}</p>}
      {searchMessage&&<p role="status">{searchMessage}</p>}
    </div>
  </section>;
}
