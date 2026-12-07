'use strict';
/* Shared municipality focus and building context for each independent MapLibre view. */
const municipalMapContexts=new Map(),municipalMaskCache=new Map(),municipalMaskRequests=new Set(),buildingRequestQueue=[];
const buildingDetailMinZoom = 12;
const municipalRasterRowCache=new Map();
let municipalContextRefreshTimer=null;
let municipalRasterOutputCanvas=null;
const municipalityData=()=>window.ABU_DHABI_MUNICIPALITIES||{};
const fullBuildingContext=()=>window.ABU_DHABI_BUILDING_CONTEXT||{metadata:mapAssets().metadata?.buildings,tiles:mapAssets().building_tiles?.tiles||[]};
function selectedMunicipality(){return(municipalityData().items||[]).find(r=>r.id===state.municipality)||null;}
function currentContextKind(){if(['radar','laboratory','common'].includes(state.view))return state.view;return state.view==='climate'?((state.climateMeasure==='lst'||state.climateMeasure==='validation')?'future':'air'):'historical';}
function scopeBounds(){const item=selectedMunicipality(),b=item?.bounds||data.geography.metadata.emirate.bounds;return[[b[0],b[1]],[b[2],b[3]]];}
function scopeName(){return selectedMunicipality()?.name||'Abu Dhabi Emirate';}
function pointInMunicipalRing(point,ring){let inside=false;for(let i=0,j=ring.length-1;i<ring.length;j=i++){
  const a=ring[i],b=ring[j];if((a[1]>point[1])!==(b[1]>point[1])&&point[0]<(b[0]-a[0])*(point[1]-a[1])/(b[1]-a[1])+a[0])inside=!inside;
}return inside;}
function pointInCurrentMunicipality(point){
  const item=selectedMunicipality();if(!item)return true;
  return(item.geojson?.features||[]).some(f=>{const polygons=f.geometry.type==='MultiPolygon'?f.geometry.coordinates:[f.geometry.coordinates];return polygons.some(p=>pointInMunicipalRing(point,p[0])&&!p.slice(1).some(h=>pointInMunicipalRing(point,h)));});
}
function municipalOutsideGeometry(){
  const item=selectedMunicipality();if(!item)return{type:'FeatureCollection',features:[]};
  if(item.outside_mask)return item.outside_mask;
  const outer=[[-180,-85],[180,-85],[180,85],[-180,85],[-180,-85]],holes=[],islands=[];
  for(const f of item.geojson.features){const polygons=f.geometry.type==='MultiPolygon'?f.geometry.coordinates:[f.geometry.coordinates];for(const p of polygons){holes.push(p[0]);for(const hole of p.slice(1))islands.push([hole]);}}
  return{type:'FeatureCollection',features:[{type:'Feature',properties:{focus:item.id},geometry:{type:'MultiPolygon',coordinates:[[outer,...holes],...islands]}}]};
}
function activeOverlayOpacity(base){return state.perspective==='3d'?state.blendOpacity:base;}
function contextOverlayBefore(target,fallback){const ctx=municipalMapContexts.get(target);return ctx&&target.getLayer(ctx.footprintLayer)?ctx.footprintLayer:fallback;}
function municipalityMask(mercator=false){
  const item=selectedMunicipality();if(!item)return null;
  const entry=municipalMaskCache.get(item.id);return entry?(mercator?entry.mercator:entry.geographic):undefined;
}
function clipMunicipalityCanvas(canvas,{mercator=false}={}){
  if(!selectedMunicipality())return;
  const mask=municipalityMask(mercator),ctx=canvas.getContext('2d');
  if(!mask){ctx.clearRect(0,0,canvas.width,canvas.height);return;}
  ctx.globalCompositeOperation='destination-in';ctx.drawImage(mask,0,0,canvas.width,canvas.height);ctx.globalCompositeOperation='source-over';
}
function contextRasterCanvas(canvas,bounds){
  // Reproject the display texture only, keeping nearest original raster/mask rows.
  const key=[canvas.height,bounds[1],bounds[3]].join(':'),spec={width:canvas.width,height:canvas.height,bounds};
  let rows=municipalRasterRowCache.get(key);
  if(!rows){rows=Array.from({length:canvas.height},(_,y)=>airMaskSourceRow(y,spec));municipalRasterRowCache.set(key,rows);}
  const output=municipalRasterOutputCanvas||(municipalRasterOutputCanvas=document.createElement('canvas'));if(output.width!==canvas.width)output.width=canvas.width;if(output.height!==canvas.height)output.height=canvas.height;const ctx=output.getContext('2d');ctx.imageSmoothingEnabled=false;ctx.clearRect(0,0,output.width,output.height);
  rows.forEach((sourceRow,y)=>ctx.drawImage(canvas,0,sourceRow,canvas.width,1,0,y,canvas.width,1));return output;
}
function encodeContextRaster(canvas,bounds){
  const output=contextRasterCanvas(canvas,bounds);
  try{return output.toDataURL();}finally{canvas.width=0;canvas.height=0;}
}
function loadMunicipalityMask(){
  const item=selectedMunicipality();if(!item||municipalMaskCache.has(item.id)||municipalMaskRequests.has(item.id))return;
  municipalMaskRequests.add(item.id);const spec=municipalityData().grid,img=new Image();
  img.onload=()=>{
    const geographic=document.createElement('canvas');geographic.width=spec.width;geographic.height=spec.height;geographic.getContext('2d').drawImage(img,0,0);
    const mercator=document.createElement('canvas');mercator.width=spec.width;mercator.height=spec.height;const ctx=mercator.getContext('2d');ctx.imageSmoothingEnabled=false;
    for(let y=0;y<spec.height;y++)ctx.drawImage(img,0,airMaskSourceRow(y,spec),spec.width,1,0,y,spec.width,1);
    municipalMaskCache.set(item.id,{geographic,mercator});municipalMaskRequests.delete(item.id);
    for(const key of municipalMaskCache.keys())if(municipalMaskCache.size>2&&key!==state.municipality)municipalMaskCache.delete(key);
    if(state.municipality===item.id)renderActiveContextMap();
  };
  img.onerror=()=>{municipalMaskRequests.delete(item.id);$('#building-context-status').textContent='Selected municipality mask could not load. Overlay withheld outside the selected area.';};
  img.src=item.mask_png_data_uri;
}
function registerMunicipalityMap(target,kind,{overview=null,before=null}={}){
  if(municipalMapContexts.has(target))return;
  const historic=kind==='historical',source=historic?'official-buildings':kind+'-context-buildings',extrusionLayer=historic?'building-extrusions':kind+'-building-extrusions',footprintLayer=kind+'-building-footprints';
  const ctx={map:target,kind,source,extrusionLayer,footprintLayer,tileIds:[],scope:null,focusScope:null,focusPerspective:null,overview};municipalMapContexts.set(target,ctx);
  if(!target.getSource(source))target.addSource(source,{type:'geojson',data:{type:'FeatureCollection',features:[]},generateId:true,tolerance:0,attribution:'Official building footprints: ADSDI; heights estimated from floor counts'});
  const boundary=before||(historic?'emirate-casing':kind==='future'?'future-emirate-casing':'regional-air-emirate-casing');
  if(!target.getLayer(footprintLayer))target.addLayer({id:footprintLayer,type:'line',source,minzoom:13,paint:{'line-color':'#45616b','line-width':.65,'line-opacity':.55}},boundary);
  if(!target.getLayer(extrusionLayer))target.addLayer({id:extrusionLayer,type:'fill-extrusion',source,minzoom:buildingDetailMinZoom,paint:{'fill-extrusion-color':'#e7eff0','fill-extrusion-height':['coalesce',['get','height_m'],9],'fill-extrusion-base':['coalesce',['get','base_m'],0],'fill-extrusion-opacity':state.buildingOpacity,'fill-extrusion-vertical-gradient':true}},boundary);
  target.on('moveend',()=>loadContextBuildingTiles(ctx));target.on('zoomend',()=>loadContextBuildingTiles(ctx));
  if(overview){
    updateContextAppearance();
    if(kind===currentContextKind()&&state.perspective==='3d')fitContextArea(target,{city:true});
    return;
  }
  target.addSource('municipal-focus-outside',{type:'geojson',data:municipalOutsideGeometry()});target.addLayer({id:'municipal-focus-outside',type:'fill',source:'municipal-focus-outside',paint:{'fill-color':'#f6f8f8','fill-opacity':1}});
  target.addSource('municipal-focus-boundary',{type:'geojson',data:selectedMunicipality()?.geojson||{type:'FeatureCollection',features:[]}});target.addLayer({id:'municipal-focus-boundary',type:'line',source:'municipal-focus-boundary',paint:{'line-color':'#0d8f80','line-width':2.2,'line-opacity':1}});
  applyMunicipalScope(ctx);updateContextAppearance();if(kind===currentContextKind()&&(selectedMunicipality()||state.perspective==='3d'))fitContextArea(target,{city:state.perspective==='3d'});
}
function applyMunicipalScope(ctx){
  if(ctx.overview)return;
  const target=ctx.map,item=selectedMunicipality(),id=item?.id||'all';ctx.scope=id;
  closeContextPopups();
  target.getSource('municipal-focus-outside').setData(municipalOutsideGeometry());target.getSource('municipal-focus-boundary').setData(item?.geojson||{type:'FeatureCollection',features:[]});
  const bounds=scopeBounds(),buffer=item?.5:3;target.setMaxBounds([[bounds[0][0]-buffer,bounds[0][1]-buffer],[bounds[1][0]+buffer,bounds[1][1]+buffer]]);
  const camera=target.cameraForBounds(bounds,{padding:48,bearing:0});target.setMinZoom(Math.max(0,camera?.zoom||6));target.setMaxZoom(24);
  target.setLayoutProperty('municipal-focus-outside','visibility',item?'visible':'none');target.setLayoutProperty('municipal-focus-boundary','visibility',item?'visible':'none');
  if(item){for(const line of ['emirate-casing','emirate-outline','municipality-outline','urban-outline','study-area-outline','future-emirate-casing','future-emirate-outline','regional-air-emirate-casing','regional-air-emirate-outline'])if(target.getLayer(line))target.setLayoutProperty(line,'visibility','none');}
  else{if(ctx.kind==='historical')updateBoundaryVisibility();else for(const line of ctx.kind==='future'?['future-emirate-casing','future-emirate-outline']:['regional-air-emirate-casing','regional-air-emirate-outline'])target.setLayoutProperty(line,'visibility','visible');}
  target.moveLayer('municipal-focus-outside');target.moveLayer('municipal-focus-boundary');loadContextBuildingTiles(ctx);
}
function fitContextArea(target=null,{city=false}={}){
  const ctx=target?municipalMapContexts.get(target):[...municipalMapContexts.values()].find(c=>c.kind===currentContextKind());if(!ctx)return;
  const item=ctx.overview?null:selectedMunicipality(),three=state.perspective==='3d',focus=item?.focus||{center:[54.373,24.466],zoom:13.4};
  if(city&&three){
    const height = ctx.map.getContainer()?.clientHeight || 700;
    const zoom = Math.max(focus.zoom || 13.4, 14.5) + Math.min(0, Math.log2(height / 700));
    ctx.map.easeTo({center:focus.center,zoom,pitch:58,bearing:-18,duration:550});
  }
  else ctx.map.fitBounds(ctx.overview?.()||scopeBounds(),{padding:48,pitch:three?50:0,bearing:0,duration:450});
  ctx.focusScope=state.municipality;ctx.focusPerspective=state.perspective;
  loadContextBuildingTiles(ctx);
}
function configureMunicipalityContext(){
  $('#municipality-focus').innerHTML='<option value="all">Whole Abu Dhabi Emirate</option>'+(municipalityData().items||[]).map(item=>`<option value="${esc(item.id)}">${esc(item.name)}</option>`).join('');
  $('#municipality-focus').value=state.municipality;
  $('#municipality-focus').addEventListener('change',event=>{
    state.municipality=event.target.value;loadMunicipalityMask();
    for(const ctx of municipalMapContexts.values())applyMunicipalScope(ctx);
    renderActiveContextMap();fitContextArea(null,{city:state.perspective==='3d'});syncContextControls();
  });
  $('#context-fit-area').addEventListener('click',()=>fitContextArea());$('#context-city-focus').addEventListener('click',()=>fitContextArea(null,{city:true}));
  $('#building-opacity').addEventListener('input',event=>{state.buildingOpacity=Number(event.target.value)/100;applyContextOpacity();syncContextControls();});
  $('#show-buildings').checked = state.perspective === '3d';
  $$('[data-map-perspective]').forEach(button => button.addEventListener('click', () => {
    const three = state.perspective !== '3d';
    setContextPerspective(three ? '3d' : '2d');
    if (three) button.closest('.panel')?.scrollIntoView?.({block: 'start', behavior: 'instant'});
  }));
  $$('[data-map-city-detail]').forEach(button => button.addEventListener('click', () => fitContextArea(null, {city:true})));
  $$('[data-map-overlay]').forEach(button => button.addEventListener('click', () => {
    setContextOpacity(60);
    button.parentElement.querySelector('[data-map-perspective]')?.focus();
  }));
  syncContextControls();
}
function renderActiveContextMap(){
  if(!data)return;
  if(state.view==='climate')renderClimate();else renderThermal();
  updateContextAppearance();syncContextControls();
}
function activateMunicipalContext(){
  const ctx=[...municipalMapContexts.values()].find(c=>c.kind===currentContextKind());if(!ctx)return;
  if(ctx.scope!==(state.municipality||'all'))applyMunicipalScope(ctx);
  const focusChanged=ctx.focusScope!==state.municipality||ctx.focusPerspective!==state.perspective;
  if(focusChanged)fitContextArea(ctx.map,{city:state.perspective==='3d'});
  updateContextAppearance();syncContextControls();
}
function syncContextControls(){
  const three=state.perspective==='3d',base=currentContextKind()==='future'?(state.futureOpacity??.92):currentContextKind()==='air'?regionalAirOpacity:state.opacity;
  $$('[data-map-perspective]').forEach(button => {
    button.textContent = three ? 'Back to 2D map' : '3D city view';
  });
  $$('[data-map-overlay]').forEach(button => {
    const contextOnly = three && state.blendOpacity === 0;
    button.hidden = !contextOnly;
    button.closest('.panel').classList.toggle('map-context-only', contextOnly);
  });
  $$('[data-map-city-detail]').forEach(button => { button.hidden = !three; });
  const opacity=activeOverlayOpacity(base);$('#layer-opacity').value=String(Math.round(opacity*100));$('#opacity-label').textContent=Math.round(opacity*100)+'%';$('#overlay-hidden-note').hidden=opacity>0;
  $('#regional-air-opacity').value=String(Math.round(activeOverlayOpacity(regionalAirOpacity)*100));$('#regional-air-opacity-label').textContent=Math.round(activeOverlayOpacity(regionalAirOpacity)*100)+'%';
  $('#building-opacity').value=String(Math.round(state.buildingOpacity*100));$('#building-opacity-label').textContent=Math.round(state.buildingOpacity*100)+'%';
  $('#context-city-focus').disabled=!three;$('#context-city-focus').textContent=selectedMunicipality()?'City detail in municipality':'Abu Dhabi city detail';
  $('#context-scope-note').textContent=state.view==='climate'&&state.climateMeasure==='validation'?'Validation cards and scatter use the selected municipality’s cell-centre subset. The comparison table retains every municipality.':selectedMunicipality()?'Map focus is restricted to this municipality. Summary cards and data exports retain their Emirate-wide definitions.':'Select a municipality to restrict the map. Summary cards and data exports describe the Emirate.';
  $('#fit-emirate').textContent=selectedMunicipality()?'Full selected area':'Full Emirate';$('#future-fit-region').textContent=selectedMunicipality()?'Full selected area':'Full Emirate';$('#regional-air-fit').textContent=selectedMunicipality()?'Full selected area':'Full Emirate';
  $('#map-mode-badge').textContent=`${three?'3D':'2D'} · ${scopeName()}`;
  $('#future-context-badge').textContent=state.climateMeasure==='validation'?'Historical test · 2019–2024':three?'3D buildings · fixed land cover':'Scenario projection · fixed land cover';$('#air-context-badge').textContent=three?'3D buildings · regional climate':'Satellite imagery · regional climate';
  $('#building-context-controls').hidden=!three;
}
function setContextOpacity(value){
  const opacity=Math.max(0,Math.min(1,Number(value)/100));
  if(state.perspective==='3d')state.blendOpacity=opacity;
  else if(currentContextKind()==='future')state.futureOpacity=opacity;
  else if(currentContextKind()==='air')regionalAirOpacity=opacity;else state.opacity=opacity;
  applyContextOpacity();syncContextControls();
}
function setContextPerspective(perspective){
  const three = perspective === '3d';
  if (three && state.perspective !== '3d' && state.blendOpacity === 0) state.blendOpacity = .58;
  state.perspective = perspective;
  $$('#perspective-buttons button').forEach(button => {
    const selected = button.dataset.perspective === perspective;
    button.classList.toggle('selected', selected);
    button.setAttribute('aria-pressed', String(selected));
  });
  closeContextPopups();
  $('#show-buildings').checked = three;
  if (!three) for (const ctx of municipalMapContexts.values()) ctx.map.setMinPitch?.(0);
  for(const ctx of municipalMapContexts.values()){
    if(ctx.kind===currentContextKind())fitContextArea(ctx.map,{city:three});
  }
  updateContextAppearance();syncContextControls();
}
function applyContextOpacity(){
  for(const ctx of municipalMapContexts.values()){
    ctx.map.setPaintProperty(ctx.extrusionLayer,'fill-extrusion-opacity',state.buildingOpacity);
    const overlay=ctx.kind==='historical'?'thermal-overlay':ctx.kind==='future'?'future-lst-overlay':ctx.kind==='laboratory'?'analysis':'regional-air-overlay';
    const base=ctx.kind==='historical'?state.opacity:ctx.kind==='future'?(state.futureOpacity??.92):ctx.kind==='laboratory'?.88:regionalAirOpacity;
    if(ctx.map.getLayer(overlay))ctx.map.setPaintProperty(overlay,'raster-opacity',activeOverlayOpacity(base));
  }
}
function updateContextAppearance(){
  const three=state.perspective==='3d',shown=three&&$('#show-buildings').checked;
  for(const ctx of municipalMapContexts.values()){
    ctx.map.setMinPitch?.(three ? 20 : 0);
    for(const id of [ctx.extrusionLayer,ctx.footprintLayer])ctx.map.setLayoutProperty(id,'visibility',shown?'visible':'none');
    ctx.map.setPaintProperty(ctx.extrusionLayer,'fill-extrusion-opacity',state.buildingOpacity);
    const overlay=ctx.kind==='historical'?'thermal-overlay':ctx.kind==='future'?'future-lst-overlay':ctx.kind==='laboratory'?'analysis':'regional-air-overlay',base=ctx.kind==='historical'?state.opacity:ctx.kind==='future'?(state.futureOpacity??.92):ctx.kind==='laboratory'?.88:regionalAirOpacity;
    if(ctx.map.getLayer(overlay))ctx.map.setPaintProperty(overlay,'raster-opacity',activeOverlayOpacity(base));
    loadContextBuildingTiles(ctx);
  }
}
function loadContextBuildingTiles(ctx){
  const active=ctx.kind===currentContextKind(),enabled=active&&state.perspective==='3d'&&$('#show-buildings').checked;
  if(!enabled||ctx.map.getZoom()<buildingDetailMinZoom){ctx.tileIds=[];ctx.map.getSource(ctx.source).setData({type:'FeatureCollection',features:[]});updateBuildingContextStatus(ctx);return;}
  const b=ctx.map.getBounds(),id=ctx.overview?'all':state.municipality;
  const tiles=(fullBuildingContext().tiles||[]).filter(t=>(id==='all'||t.municipality_ids?.includes(id))&&t.bounds[0]<=b.getEast()&&t.bounds[2]>=b.getWest()&&t.bounds[1]<=b.getNorth()&&t.bounds[3]>=b.getSouth());
  ctx.tileIds=tiles.map(t=>t.id);visibleBuildingTileIds=ctx.tileIds;
  const center=ctx.map.getCenter();tiles.sort((a,b)=>{const dist=t=>((t.bounds[0]+t.bounds[2])/2-center.lng)**2+((t.bounds[1]+t.bounds[3])/2-center.lat)**2;return dist(a)-dist(b);});
  for(const tile of tiles)if(!buildingTileCache.has(tile.id)&&!buildingTilePending.has(tile.id)&&!buildingRequestQueue.some(t=>t.id===tile.id))buildingRequestQueue.push(tile);
  pumpMunicipalBuildingQueue();refreshContextBuildings(ctx);
}
function pumpMunicipalBuildingQueue(){
  const wanted=new Set([...municipalMapContexts.values()].flatMap(c=>c.tileIds));
  while(buildingTilePending.size<6&&buildingRequestQueue.length){
    const tile=buildingRequestQueue.shift();if(!wanted.has(tile.id)||buildingTileCache.has(tile.id))continue;
    buildingTilePending.add(tile.id);const script=document.createElement('script');script.src=tile.file.startsWith('data/')?tile.file:'data/buildings/'+tile.file;script.async=true;
    script.onload=()=>{script.remove();buildingTilePending.delete(tile.id);if(!buildingTileCache.has(tile.id))$('#building-context-status').textContent='A footprint chunk did not register correctly; moving the map retries it.';pumpMunicipalBuildingQueue();scheduleContextBuildingRefresh();};
    script.onerror=()=>{script.remove();buildingTilePending.delete(tile.id);$('#building-context-status').textContent='Some footprint chunks could not load. Keep the complete dashboard folder together; moving the map retries them.';pumpMunicipalBuildingQueue();};
    document.head.appendChild(script);
  }
}
function scheduleContextBuildingRefresh(){clearTimeout(municipalContextRefreshTimer);municipalContextRefreshTimer=setTimeout(()=>{for(const ctx of municipalMapContexts.values())refreshContextBuildings(ctx);},120);}
function refreshContextBuildings(ctx){
  if(ctx.kind!==currentContextKind()||state.perspective!=='3d'||!$('#show-buildings').checked)return;
  const id=ctx.overview?'all':state.municipality,features=[];
  for(const key of ctx.tileIds){for(const feature of buildingTileCache.get(key)?.features||[]){if(id==='all'||feature.properties.municipality_id===id)features.push(feature);}}
  ctx.map.getSource(ctx.source).setData({type:'FeatureCollection',features});updateBuildingContextStatus(ctx,features.length);
  const keep=new Set([...municipalMapContexts.values()].flatMap(c=>c.tileIds));
  for(const key of buildingTileCache.keys())if(buildingTileCache.size>24&&!keep.has(key))buildingTileCache.delete(key);
}
function updateBuildingContextStatus(ctx,count=0){
  if(ctx.kind!==currentContextKind())return;
  const loaded=ctx.tileIds.filter(id=>buildingTileCache.has(id)).length,total=ctx.tileIds.length,metadata=fullBuildingContext().metadata||{};
  const note=state.perspective!=='3d'?'Choose 3D buildings to explore the official footprints.':ctx.map.getZoom()<buildingDetailMinZoom?'Use City detail or zoom in to load individual buildings.':`${count.toLocaleString()} building pieces loaded · ${loaded}/${total} visible chunks · ${['radar','common'].includes(ctx.kind)?'Abu Dhabi city':ctx.overview?'Abu Dhabi Emirate':scopeName()}`;
  const status = note + (state.perspective === '3d' ? ' · heights are estimates' : '');
  $('#building-context-status').textContent = status;
  const panel = ctx.map.getContainer()?.closest('.panel');
  const mapStatus = panel?.querySelector('[data-map-building-status]');
  if (mapStatus) {
    mapStatus.hidden = state.perspective !== '3d';
    if (mapStatus.textContent !== status) mapStatus.textContent = status;
  }
  $('#building-context-provenance').textContent='Official inventory footprints; heights estimated from floors × 3 m. Neutral buildings sit above the transparent map. This inventory includes unverified, under-construction and unbuilt-status records; source status is shown on click. Building temperatures are not measured.';
  if(metadata.display_features){
    const fallback=metadata.height_source_counts?.assumed_9m||0;
    $('#building-context-provenance').textContent+=` Source checked ${metadata.inventory_verified_date || 'against the official inventory'}. ${Number(metadata.display_features).toLocaleString()} display footprints. ${Number(fallback).toLocaleString()} (${(fallback/metadata.display_features*100).toFixed(1)}%) use an assumed 9 m because valid floor counts are unavailable.`;
  }
  $('#building-note').textContent=$('#building-context-provenance').textContent;
}
function showContextBuildingPopup(event,kind){
  const ctx=[...municipalMapContexts.values()].find(c=>c.kind===kind);if(!ctx)return false;
  ctx.popup?.remove();
  if(state.perspective!=='3d'||!$('#show-buildings').checked||!event.point)return false;
  const feature=ctx.map.queryRenderedFeatures(event.point,{layers:[ctx.extrusionLayer]})[0];if(!feature)return false;
  activePopup?.remove();futureLstPopup?.remove();regionalAirPopup?.remove();
  const p=feature.properties||{};
  const heightBasis=p.height_source==='assumed_9m'?'Assumed 9 m; valid floor count unavailable':'Recorded floors × assumed 3 m per floor';
  const html=`<strong>${esc(p.name||'Official building footprint')}</strong><br>Municipality: ${esc(p.municipality_id||scopeName())}<br>Official record: ${esc(p.original_objectid||p.id||'not specified')}<br>Source status: ${esc(p.physical_status||'not specified')}<br>Display height: ${f(Number(p.height_m),1)} m<br>Floors: ${esc(p.floors??'unavailable')}<br>Height basis: ${esc(heightBasis)}<br><small>Official inventory footprint; height is a display estimate. Neutral buildings provide geometric context. Click the ground for coarse map-cell values; no building temperature is measured.</small>`;
  ctx.popup?.remove();ctx.popup=new maplibregl.Popup({maxWidth:'350px'}).setLngLat(event.lngLat).setHTML(html).addTo(ctx.map);return true;
}
function closeContextPopups(){
  for(const ctx of municipalMapContexts.values())ctx.popup?.remove();
  activePopup?.remove();futureLstPopup?.remove();regionalAirPopup?.remove();
}
window.registerAbuDhabiBuildingTile=(id,geojson)=>{buildingTileCache.set(id,geojson);scheduleContextBuildingRefresh();};
