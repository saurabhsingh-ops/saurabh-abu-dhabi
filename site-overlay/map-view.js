'use strict';
let mapReady=false,activePopup=null,liveBasemapErrors=0,landAlphaImage=null,landAlphaCanvas=null;
const buildingTileCache=new Map(),buildingTilePending=new Set();let visibleBuildingTileIds=[],buildingRefreshTimer=null;
window.registerAbuDhabiBuildingTile=(id,geojson)=>{buildingTileCache.set(id,geojson);buildingTilePending.delete(id);clearTimeout(buildingRefreshTimer);buildingRefreshTimer=setTimeout(refreshVisibleBuildings,120);};
const mapAssets=()=>window.ABU_DHABI_MAP_ASSETS||{};
const hotspotData=()=>window.ABU_DHABI_HOTSPOTS||{};
const repairData=()=>window.ABU_DHABI_COVERAGE_REPAIR||{};
const hotspotColors={'-3':[33,102,172],'-2':[103,169,207],'-1':[209,229,240],'1':[253,219,199],'2':[239,138,98],'3':[178,24,43]};
function getHotspotMap(){
  const variant=state.gapEstimates&&['mean_all','baseline'].includes(state.mapKey)?'model_assisted':'observed';
  return(hotspotData().maps||[]).find(r=>r.key===state.mapKey&&r.target===state.target&&r.distance_km===state.distance&&r.analysis_basis===variant);
}
function imageCoordinates(bounds){return[[bounds[0],bounds[3]],[bounds[2],bounds[3]],[bounds[2],bounds[1]],[bounds[0],bounds[1]]];}
function basemapDefinition(){
  const satellite=$('#basemap').value==='satellite';
  return satellite?{tiles:['https://server.arcgisonline.com/ArcGIS/rest/services/World_Imagery/MapServer/tile/{z}/{y}/{x}'],maxzoom:19,attribution:'Source: Esri, Vantor, Earthstar Geographics, and the GIS User Community'}:
    {tiles:['https://server.arcgisonline.com/ArcGIS/rest/services/Canvas/World_Light_Gray_Base/MapServer/tile/{z}/{y}/{x}'],maxzoom:16,attribution:'Esri, HERE, Garmin, © OpenStreetMap contributors, and the GIS User Community'};
}
function fullEmirateExtent(){const b=data?.geography?.metadata?.emirate?.bounds;return b?[[b[0],b[1]],[b[2],b[3]]]:extent;}
function fitFullEmirate(){fitContextArea(map);}

function setupMap(){
  if(!window.maplibregl){$('#map').innerHTML='<div class="chart-empty">The map renderer could not load. Reopen the complete dashboard folder, including its vendor files.</div>';return;}
  const assets=mapAssets(),base=basemapDefinition(),style={version:8,sources:{},layers:[{id:'map-background',type:'background',paint:{'background-color':'#d8e3e5'}}]};
  for(const [i,item]of(assets.fallback_images||[]).entries()){
    style.sources['context-'+i]={type:'image',url:item.data_url,coordinates:imageCoordinates(item.bounds)};
    style.layers.push({id:'context-'+i,type:'raster',source:'context-'+i,paint:{'raster-opacity':1}});
  }
  style.sources['live-base']={type:'raster',tiles:base.tiles,tileSize:256,maxzoom:base.maxzoom,attribution:base.attribution};
  style.layers.push({id:'live-base',type:'raster',source:'live-base',paint:{'raster-opacity':1}});
  const bbox=data.geography?.metadata?.emirate?.bounds||data.satellite.aoi_bbox;
  const constrainedBounds=[[bbox[0]-3,bbox[1]-3],[bbox[2]+3,bbox[3]+3]];
  try{map=new maplibregl.Map({container:'map',style,center:[(bbox[0]+bbox[2])/2,(bbox[1]+bbox[3])/2],zoom:7,minZoom:0,maxZoom:24,maxBounds:constrainedBounds,renderWorldCopies:false,pitch:0,bearing:0,maxPitch:65,attributionControl:false,pixelRatio:Math.min(window.devicePixelRatio||1,1.5),maxTileCacheSize:48,maxTileCacheZoomLevels:2,antialias:false});}
  catch(error){$('#map').innerHTML='<div class="chart-empty">This browser could not initialize WebGL. Open the dashboard in a current Chrome or Edge browser with graphics acceleration enabled. The downloaded observations and exports remain available.</div>';console.error(error);return;}
  map.addControl(new maplibregl.NavigationControl({visualizePitch:true}),'top-left');
  map.addControl(new maplibregl.FullscreenControl({container:$('#thermal-map-panel')}),'top-right');
  map.addControl(new maplibregl.AttributionControl({compact:true,customAttribution:'Urban building context: ADSDI; heights estimated'}),'bottom-right');
  map.on('load',()=>{
    mapReady=true;const bbox=data.satellite.aoi_bbox;extent=[[bbox[0],bbox[1]],[bbox[2],bbox[3]]];applyStudyZoomLimits();map.fitBounds(fullEmirateExtent()||extent,{padding:48,pitch:0,bearing:0,duration:0});
    addBoundaryLayers();addBuildingLayer();renderThermal();updateBoundaryVisibility();updateBuildingVisibility();
    setMapBadge();loadLandAlpha();
  });
  map.on('error',event=>{
    if(event.sourceId==='live-base'){
      liveBasemapErrors++;$('#basemap-status').hidden=false;$('#basemap-status').textContent='Online imagery is unavailable here. Downloaded satellite context remains visible.';
    }
  });
  map.on('click',showMapPopup);
  map.on('pitchend',setMapBadge);
  map.on('moveend',loadVisibleBuildingTiles);
  map.on('resize',applyStudyZoomLimits);
}
function applyStudyZoomLimits(){
  if(!mapReady||!extent)return;
  const camera=map.cameraForBounds(scopeBounds(),{padding:48,bearing:0});
  const minimum=Math.max(0,Math.min(10.5,camera?.zoom||9.2));
  map.setMinZoom(minimum);map.setMaxZoom(24);
}
function addBoundaryLayers(){
  const inputs=[['emirate',data.geography?.emirate,'#59dcc6',2.2,null],['municipality',data.geography?.municipality,'#718895',1.3,[5,4]],['urban',data.geography?.urban_footprints,'#67d5c5',1.7,null],['study-area',studyExtentGeoJSON(),'#b09de9',2.5,null]];
  for(const[id,geojson,color,width,dashes]of inputs){if(!geojson)continue;map.addSource(id,{type:'geojson',data:geojson,...(id==='emirate'?{attribution:'Emirate boundary: Abu Dhabi Spatial Data Infrastructure'}:{})});const paint={'line-color':color,'line-width':width,'line-opacity':.95};if(dashes)paint['line-dasharray']=dashes;if(id==='emirate')map.addLayer({id:'emirate-casing',type:'line',source:id,paint:{'line-color':'#153c43','line-width':5,'line-opacity':.85}});map.addLayer({id:id+'-outline',type:'line',source:id,paint});}
}
function addBuildingLayer(){registerMunicipalityMap(map,'historical');}

function loadVisibleBuildingTiles(){const ctx=municipalMapContexts.get(map);if(ctx)loadContextBuildingTiles(ctx);}

function refreshVisibleBuildings(){for(const ctx of municipalMapContexts.values())refreshContextBuildings(ctx);}

function setBasemap(){
  if(!mapReady)return;const base=basemapDefinition();if(map.getLayer('live-base'))map.removeLayer('live-base');if(map.getSource('live-base'))map.removeSource('live-base');
  map.addSource('live-base',{type:'raster',tiles:base.tiles,tileSize:256,maxzoom:base.maxzoom,attribution:base.attribution});
    const before=['thermal-overlay','historical-building-footprints','building-extrusions','municipality-outline','urban-outline','emirate-outline','study-area-outline'].find(id=>map.getLayer(id));
  map.addLayer({id:'live-base',type:'raster',source:'live-base',paint:{'raster-opacity':1}},before);
  $('#basemap-status').hidden=true;liveBasemapErrors=0;setMapBadge();
}
function setMapBadge(){if(data)syncContextControls();}

function updateBuildingVisibility(event){
  if(event?.target?.checked&&state.perspective!=='3d'){
    setContextPerspective('3d');
    return;
  }
  updateContextAppearance();syncContextControls();
}

function updateBoundaryVisibility(){
  if(!mapReady)return;
  if(selectedMunicipality()){for(const id of ['municipality-outline','urban-outline','study-area-outline','emirate-casing','emirate-outline'])if(map.getLayer(id))map.setLayoutProperty(id,'visibility','none');$('.emirate-boundary-key').hidden=true;$('.study-boundary-key').hidden=true;return;}for(const id of['municipality-outline','urban-outline'])if(map.getLayer(id))map.setLayoutProperty(id,'visibility',$('#show-boundary').checked?'visible':'none');
  if(map.getLayer('study-area-outline'))map.setLayoutProperty('study-area-outline','visibility',$('#show-study-boundary').checked?'visible':'none');
  for(const id of['emirate-casing','emirate-outline'])if(map.getLayer(id))map.setLayoutProperty(id,'visibility',$('#show-emirate-boundary').checked?'visible':'none');
  $('.emirate-boundary-key').hidden=!$('#show-emirate-boundary').checked;
  $('.study-boundary-key').hidden=!$('#show-study-boundary').checked;
}
function interpolateColor(t,colors){t=Math.max(0,Math.min(.999999,t));const k=t*(colors.length-1),i=Math.floor(k),p=k-i;return colors[i].map((x,n)=>Math.round(x*(1-p)+colors[i+1][n]*p));}
function observedGrid(){const m=currentMap();if(state.layer==='ndvi'&&state.ndviSource==='sentinel'&&m?.key==='2024')return repairData().sentinel_ndvi?.grid;return state.layer==='ndvi'?data.vegetation?.maps?.find(x=>x.key===m?.key)?.grid:m?.grid;}
function reconstructionForCurrent(){const target=state.layer==='ndvi'?'ndvi':state.target;if(state.layer==='ndvi'&&state.ndviSource==='sentinel')return null;return(repairData().reconstructions?.maps||[]).find(r=>r.key===state.mapKey&&r.target===target&&r.validation_passed);}
function displayGrid(){
  if(state.layer==='persistence')return persistenceGrid();
  const base=observedGrid();if(!base||state.layer==='hotspots'||!state.gapEstimates)return base;
  const model=reconstructionForCurrent();if(!model)return base;
  const target=state.layer==='ndvi'?'ndvi':state.target,estimate=model.grid.estimate;
  const flags=(base[target]||[]).map((v,i)=>!Number.isFinite(v)&&Number.isFinite(estimate[i])?1:0);
  return{...base,[target]:(base[target]||[]).map((v,i)=>Number.isFinite(v)?v:estimate[i]),estimated_flags:flags,model_uncertainty:model.grid.uncertainty_radius||model.grid.uncertainty};
}
function loadLandAlpha(){
  const spec=window.ABU_DHABI_LAND_ALPHA;if(!spec||landAlphaImage)return;
  const img=new Image();img.onload=()=>{landAlphaImage=img;landAlphaCanvas=document.createElement('canvas');landAlphaCanvas.width=spec.width;landAlphaCanvas.height=spec.height;landAlphaCanvas.getContext('2d').drawImage(img,0,0);if(data)renderThermal();};img.src=spec.png_data_uri;
}
function mapColor(value,categorical=false){
  if(!Number.isFinite(value))return[154,171,179];
  if(categorical)return value===0?[237,240,242]:hotspotColors[value];
  return mapScaleRGB(value,activeThermalScale||mapScale(state.layer==='ndvi'?'ndvi':'lst',[],{target:state.target}));
}
function colorBuildingContext(feature){
  let pt=feature.geometry?.coordinates;while(Array.isArray(pt?.[0]))pt=pt[0];
  const g=state.layer==='hotspots'?getHotspotMap()?.grid:displayGrid();let color=[154,166,164];
  if(g&&pt){const b=g.bounds,c=Math.floor((pt[0]-b[0])/(b[2]-b[0])*g.width),r=Math.floor((b[3]-pt[1])/(b[3]-b[1])*g.height);if(c>=0&&r>=0&&c<g.width&&r<g.height){const i=r*g.width+c; color=mapColor(state.layer==='hotspots'?g.classes[i]:g[state.layer==='ndvi'?'ndvi':state.target]?.[i],state.layer==='hotspots')||color;}}
  return{...feature,properties:{...feature.properties,thermal_context_color:`rgb(${color.join(',')})`}};
}
function dataSupportCaption(grid,target){const n=grid?.estimated_flags?.filter(Boolean).length||0;return(n?`${n} model-estimated cells; source identified on click.`:'Observed cells.')+' ~1 km values on mapped Emirate land. Water remains satellite context.';}
function drawMapGrid(grid,values,{low=0,high=1,colors=null,categorical=false,scale:colorScale=null}={}){
  if(!mapReady||!grid||!values)return;
  const small=document.createElement('canvas');small.width=grid.width;small.height=grid.height;
  const source=small.getContext('2d'),pixels=source.createImageData(grid.width,grid.height);
  values.forEach((value,i)=>{const color=Number.isFinite(value)?(categorical?(value===0?[237,240,242]:hotspotColors[value]):colorScale?mapScaleRGB(value,colorScale):interpolateColor((value-low)/(high-low),colors)):[154,171,179];if(color)pixels.data.set([...color,255],i*4);});source.putImageData(pixels,0,0);
  const spec=window.ABU_DHABI_LAND_ALPHA,scale=spec?spec.width/grid.width:4,canvas=document.createElement('canvas');canvas.width=grid.width*scale;canvas.height=grid.height*scale;
  const ctx=canvas.getContext('2d');ctx.imageSmoothingEnabled=false;ctx.drawImage(small,0,0,canvas.width,canvas.height);
  if(state.markEstimates&&grid.estimated_flags){ctx.strokeStyle='rgba(20,45,49,.45)';ctx.lineWidth=1;grid.estimated_flags.forEach((flag,i)=>{if(!flag)return;const x=i%grid.width*scale,y=Math.floor(i/grid.width)*scale;ctx.save();ctx.beginPath();ctx.rect(x,y,scale,scale);ctx.clip();for(let d=-scale;d<scale*2;d+=12){ctx.beginPath();ctx.moveTo(x+d,y);ctx.lineTo(x+d+scale,y+scale);ctx.stroke();}ctx.restore();});}
  if(landAlphaImage){ctx.globalCompositeOperation='destination-in';ctx.drawImage(landAlphaImage,0,0,canvas.width,canvas.height);ctx.globalCompositeOperation='source-over';}
  clipMunicipalityCanvas(canvas);
  const image={url:encodeContextRaster(canvas,grid.bounds),coordinates:imageCoordinates(grid.bounds)};
  if(map.getSource('thermal-data'))map.getSource('thermal-data').updateImage(image);else{map.addSource('thermal-data',{type:'image',...image});const before=contextOverlayBefore(map,'emirate-casing');map.addLayer({id:'thermal-overlay',type:'raster',source:'thermal-data',paint:{'raster-opacity':activeOverlayOpacity(state.opacity),'raster-resampling':'nearest','raster-fade-duration':0}},before);}
  if(state.perspective==='3d')refreshVisibleBuildings();
}
function renderThermal(){
  if(state.layer==='persistence'){syncMapControls();syncMapSymbologyControl();renderPersistence();return;}
  if(window.regionalSelectionReady&&!window.regionalSelectionReady(state)){
    const selected={...state};window.requestRegionalSelection(selected).then(current=>{if(current)renderThermal();}).catch(error=>{toast(error.message);console.error(error);});return;
  }
  syncMapControls();syncMapSymbologyControl();renderExperience();
  $('#map-period-help').textContent=state.mapKey==='mean_all'?'Average of 2002–2024 summers; at least 12 observed years per observed mean.':state.mapKey==='baseline'?'Average of 2002–2020 summers; at least 12 observed years per observed mean.':'June–August seasonal observations.';
  if(state.layer==='hotspots'){renderHotspots();return;}if(state.layer==='ndvi'){renderVegetationMap();return;}
  activePopup?.remove();$('#continuous-legend').hidden=false;$('#hotspot-legend').hidden=true;
  $('.context-kicker').textContent='LAND SURFACE TEMPERATURE';$('#context-measurement').textContent='Radiometric surface temperature';
  const m=currentMap(),g=m?.grid,s=mapStats(m,state.target),day=state.target==='day';
  const shown=displayGrid();$('#estimate-controls').hidden=!reconstructionForCurrent();
  const scale=activeThermalScale=mapScale('lst',shown?.[state.target],{target:state.target});
  $('#legend-label').textContent='Land surface temperature';$('.legend-title strong').textContent='°C';paintMapLegend('historical',scale);
  $('#map-title').textContent=`${day?'Daytime':'Nighttime'} land surface temperature`;$('#map-description').textContent=`${m?.label||'Satellite observations'} · thermal support approximately 1 km`;
  $('#resolution-pill').textContent='MODIS · ~1 km';$('#map-footnote').textContent=dataSupportCaption(shown,state.target)+' Zooming does not increase thermal resolution.';
  $('#context-value').textContent=Number.isFinite(s.mean)?`${f(s.mean)} °C`:'—';$('#context-period').textContent=m?.short_label||m?.label||'—';$('#context-sensor').textContent='MODIS Terra';$('#context-resolution').textContent='About 1 km';
  $('#context-description').textContent=`Average ${day?'daytime':'nighttime'} surface temperature across observed cells. Marked estimates are excluded from this average. Surface temperature describes roofs, ground and vegetation.`;
  $('#map-coverage').textContent=`${s.valid.toLocaleString()} observed ${day?'day':'night'} grid cells · ${shown?.estimated_flags?.filter(Boolean).length||0} displayed estimates`;
  $('#boundary-note').textContent=data.geography?.boundary_note||'';$('#sat-source').href=data.satellite?.source_url||'#';
  drawMapGrid(shown,shown?.[state.target],{scale});
  const ds=mapStats(m,'day'),ns=mapStats(m,'night'),row=data.satellite.annual.find(r=>String(r.year)===m?.key);
  const urban=repairData().analysis_support_mask||[],urbanN=urban.filter(Boolean).length,urbanObserved=(g?.[state.target]||[]).filter((v,i)=>urban[i]&&Number.isFinite(v)).length;
  const urbanShown=(shown?.[state.target]||[]).filter((v,i)=>urban[i]&&Number.isFinite(v)).length;
  $('#sat-metrics').innerHTML=metric('Mean daytime LST',f(ds.mean),'°C',m?.short_label||'Observed cells')+metric('Mean nighttime LST',f(ns.mean),'°C',m?.short_label||'Observed cells')+metric('Summers available',data.satellite.annual.length,'summers',data.satellite.record_label,true)+metric('Emirate land coverage',urbanN?f(urbanShown/urbanN*100,0):'—','%',urbanN?`${f(urbanObserved/urbanN*100,0)}% observed · ${f((urbanShown-urbanObserved)/urbanN*100,0)}% estimated · terrestrial support`:'Terrestrial and mixed coastal support');
}
function renderVegetationMap(){
  renderExperience();
  activePopup?.remove();$('#continuous-legend').hidden=false;$('#hotspot-legend').hidden=true;
  const m=currentMap(),g=displayGrid(),observed=observedGrid(),v=g?.ndvi||[],avg=mapStats({grid:observed},'ndvi').mean,sentinel=state.ndviSource==='sentinel'&&m?.key==='2024';
  $('#estimate-controls').hidden=!reconstructionForCurrent();
  $('.context-kicker').textContent='VEGETATION';$('#context-measurement').textContent='Normalized vegetation index';$('#map-title').textContent='Normalized Difference Vegetation Index';$('#map-description').textContent=sentinel?'June–August 2024 · independent Sentinel-2 observations':`${m?.label} · annual MODIS observations combined`; $('#resolution-pill').textContent=sentinel?'Sentinel-2 · observed NDVI':'MODIS · 500 m source';
  const scale=activeThermalScale=mapScale('ndvi',v);$('#legend-label').textContent='Vegetation index';$('.legend-title strong').textContent='NDVI';paintMapLegend('historical',scale);
  $('#context-value').textContent=f(avg,3);$('#context-period').textContent=m?.short_label||'—';$('#context-sensor').textContent=sentinel?'Sentinel-2':'MODIS Terra';$('#context-resolution').textContent=sentinel?'10 m bands · ~1 km display':'500 m source';$('#context-description').textContent=sentinel?'Independent Sentinel-2 summer NDVI from cloud-screened monthly optical composites. At least two observed months are required; counts are available on click. These values are not fused into the historical MODIS series.':'Mean NDVI over observed cells, including explicitly flagged coastal and marginal-quality retrievals. Model estimates are excluded from the mean.';
  $('#map-footnote').textContent=dataSupportCaption(g,'ndvi');
  $('#boundary-note').textContent=data.geography?.boundary_note||'';$('#sat-source').href=sentinel?repairData().sentinel_ndvi?.source_url||'#':data.vegetation?.source_url||'#';$('#map-coverage').textContent=`${observed?.ndvi?.filter(Number.isFinite).length||0} observed NDVI cells · ${g?.estimated_flags?.filter(Boolean).length||0} displayed estimates`;
  drawMapGrid(g,v,{scale});const ds=mapStats(m,'day'),ns=mapStats(m,'night');$('#sat-metrics').innerHTML=metric('Mean vegetation index',f(avg,3),'NDVI',m?.short_label||'Summer',true)+metric('Mean daytime LST',f(ds.mean),'°C','Thermal source · different support')+metric('Mean nighttime LST',f(ns.mean),'°C','Thermal source · different support')+metric('Valid vegetation cells',v.filter(Number.isFinite).length.toLocaleString(),'','QA-screened display grid');
}
function renderHotspots(){
  renderExperience();
  activePopup?.remove();$('#continuous-legend').hidden=true;$('#hotspot-legend').hidden=false;
  $('#estimate-controls').hidden=!['mean_all','baseline'].includes(state.mapKey);
  const m=currentMap(),h=getHotspotMap(),day=state.target==='day';
  $('.context-kicker').textContent='GETIS–ORD Gi*';$('#context-measurement').textContent='Spatial clustering statistic';$('#map-title').textContent=`${day?'Daytime':'Nighttime'} thermal hotspots and coldspots`;
  $('#map-description').textContent=`${m?.label} · ${state.distance} km neighbourhood`;$('#resolution-pill').textContent=h?.input_contains_model_estimates?'Exploratory Gi* · observed + estimated input':'Gi* · observed input';
  const hot=h?.hot_cells_q05??0,cold=h?.cold_cells_q05??0;
  $('#context-value').textContent=h?`${hot.toLocaleString()} hot cells`:'—';$('#context-period').textContent=m?.short_label||'—';$('#context-sensor').textContent='MODIS LST + Gi*';$('#context-resolution').textContent=`~1 km · ${state.distance} km weights`;
  $('#context-description').textContent=`Hot and cold clusters are statistically defined relative to the selected land-cell field. Counts use FDR-adjusted q ≤ 0.05. When estimates are included, significance is conditional on the completed field; model uncertainty is not propagated.`;
  $('#boundary-note').textContent='Binary distance weights include the focal cell. At least eight eligible cells are required per neighbourhood. Darker gray marks untested land cells; open water remains basemap context.';$('#sat-source').href='https://pro.arcgis.com/en/pro-app/latest/tool-reference/spatial-statistics/hot-spot-analysis.htm';
  $('#map-coverage').textContent=h?`${h.valid_cells.toLocaleString()} tested land cells · ${state.distance} km band · q adjusted separately for this map`:'No hotspot analysis exists for this selection.';
  if(h)drawMapGrid(h.grid,h.grid.classes,{categorical:true});
  const tested=h?.valid_cells||0;$('#hotspot-legend-note').textContent=h?.input_contains_model_estimates?'Observed + estimated mean LST. Exploratory q values are conditional on this completed field.':'Observed mean LST only. q = BH-FDR adjusted two-sided p.';
  $('#sat-metrics').innerHTML=metric('Hot-cluster cells',tested?f(hot/tested*100,1):'—','%',`${hot.toLocaleString()} cells · q ≤ 0.05`,true)+metric('Cold-cluster cells',tested?f(cold/tested*100,1):'—','%',`${cold.toLocaleString()} cells · q ≤ 0.05`)+metric('Neighbourhood',state.distance,'km','Fixed distance · at least 8 cells')+metric('Tested cells',tested.toLocaleString(),'',h?.input_contains_model_estimates?'Observed + estimated input':'Observed input');
}
function showMapPopup(event){
  if(!pointInCurrentMunicipality([event.lngLat.lng,event.lngLat.lat])){activePopup?.remove();return;}
  if(showContextBuildingPopup(event,'historical'))return;
  if(state.layer==='persistence'){showThermalInsightPopup(event);return;}
  if(!mapReady)return;const building=map.getLayer('building-extrusions')&&$('#show-buildings').checked?map.queryRenderedFeatures(event.point,{layers:['building-extrusions']})[0]:null;
  let content='';
  if(building&&state.perspective==='3d'){
    const p=building.properties;content=`<strong>${esc(p.name||'Official building footprint')}</strong><br>Display height: ${f(Number(p.height_m),1)} m<br>Floors: ${esc(p.floors??'unknown')}<br>Status: ${esc(p.physical_status||'not specified')}<br>Height basis: ${esc(p.height_source||'estimated')}<br><small>Geometry: Abu Dhabi official source. Heights are estimates. Neutral buildings provide geometric context; temperatures are not measured per building.</small>`;
  }else{
    const grid=displayGrid();if(!grid)return;const b=grid.bounds,col=Math.floor((event.lngLat.lng-b[0])/(b[2]-b[0])*grid.width),row=Math.floor((b[3]-event.lngLat.lat)/(b[3]-b[1])*grid.height);if(col<0||row<0||col>=grid.width||row>=grid.height){activePopup?.remove();activePopup=new maplibregl.Popup({maxWidth:'310px'}).setLngLat(event.lngLat).setHTML('<strong>Outside the analysed Emirate grid</strong><br>Analyses are clipped to official Abu Dhabi Emirate terrestrial support.').addTo(map);return;}
    const i=row*grid.width+col,m=currentMap();
    if(landAlphaCanvas){const spec=window.ABU_DHABI_LAND_ALPHA,x=Math.min(spec.width-1,Math.max(0,Math.floor((event.lngLat.lng-b[0])/(b[2]-b[0])*spec.width))),y=Math.min(spec.height-1,Math.max(0,Math.floor((b[3]-event.lngLat.lat)/(b[3]-b[1])*spec.height)));if(landAlphaCanvas.getContext('2d').getImageData(x,y,1,1).data[3]<16){activePopup?.remove();activePopup=new maplibregl.Popup({maxWidth:'280px'}).setLngLat(event.lngLat).setHTML('Water or outside the land-display geometry.').addTo(map);return;}}
    if(state.layer==='hotspots'){
      const h=getHotspotMap(),z=h?.grid.z[i],q=h?.grid.q[i],cls=h?.grid.classes[i];
      content=Number.isFinite(z)?`<strong>${cls>0?'Hotspot':cls<0?'Coldspot':'Not significant'}</strong><br>Gi* z: ${f(z,3)}<br>FDR q: ${Number(q).toPrecision(3)}<br>Neighbourhood: ${state.distance} km<br>${esc(m.label)}<br><small>${h.input_contains_model_estimates?'Model-assisted exploratory field; q is conditional, not model-uncertainty adjusted.':'Observed-input exploratory clustering.'} ~1 km support.</small>`:'Untested land cell: too few eligible neighbours. No hotspot or coldspot class is assigned.';
    }else{
      const ndvi=state.layer==='ndvi',target=ndvi?'ndvi':state.target,value=grid[target]?.[i],estimated=Boolean(grid.estimated_flags?.[i]);
      let source=estimated?'Cross-validated Random Forest period estimate':m.key==='mean_all'?'Observed multi-year MODIS summer mean':ndvi?(state.ndviSource==='sentinel'?'Sentinel-2 optical observation':({1:'Original MODIS observation',2:'Recovered mixed-coastal MODIS observation',3:'Qualified marginal MODIS observation'}[grid.source_flags?.[i]]||'MODIS observation')):grid[target+'_quality_class']?.[i]===2?'Qualified MODIS observations, including source QA ≤2 K':'Strict-quality MODIS observation';
      const years=grid[target+'_valid_years']?.[i]??grid.valid_years?.[i];
      const uncertainty=(Number.isFinite(years)?`<br>Accepted observation years: ${years}/${state.mapKey==='mean_all'?23:state.mapKey==='baseline'?19:1}`:'')+(estimated&&Number.isFinite(grid.model_uncertainty?.[i])?`<br>CV 90% error radius: ±${f(grid.model_uncertainty[i],2)} ${ndvi?'NDVI':'°C'}`:'')+(ndvi&&state.ndviSource==='sentinel'?`<br>Accepted scene composites: ${grid.observations?.[i]||0}<br>Months observed: ${grid.months_observed?.[i]||0}/3`:'')+(!ndvi&&state.mapKey==='baseline'?`<br>Observed summers at this cell: ${grid[target+'_valid_years']?.[i]??0}/19${estimated?'<br>Reconstruction trained directly on observed period means.':''}`:'');
      content=Number.isFinite(value)?`<strong>${f(value,ndvi?3:1)} ${ndvi?'NDVI':'°C'}</strong><br>${ndvi?'Vegetation index':state.target==='day'?'Daytime land surface temperature':'Nighttime land surface temperature'}<br>${esc(m.label)}<br>${esc(source)}${uncertainty}<br><small>${estimated?'Reconstructed period value; not a direct satellite observation.':'Grid-cell value, not an individual building measurement.'}</small>`:'No accepted observation or validated estimate at this location.';
    }
  }
  activePopup?.remove();activePopup=new maplibregl.Popup({maxWidth:'320px'}).setLngLat(event.lngLat).setHTML(content).addTo(map);
}
function exportHotspotGrid(){
  const h=getHotspotMap();if(!h)return toast('No hotspot data are available for this selection.');const g=h.grid,b=g.bounds,rows=[],support=g.support_mask||repairData().hotspot_support_mask||repairData().analysis_support_mask;
  g.z.forEach((z,i)=>{if(!support?.[i])return;rows.push({longitude:b[0]+(i%g.width+.5)*(b[2]-b[0])/g.width,latitude:b[3]-(Math.floor(i/g.width)+.5)*(b[3]-b[1])/g.height,period:h.key,target:h.target,distance_km:h.distance_km,tested:Number.isFinite(z),gi_star_z:z,p_two_sided:g.p[i],q_bh_fdr:g.q[i],class:g.classes[i],neighbors:g.neighbor_count[i],input_source_flag:g.source_flags?.[i]??null,input_contains_model_estimates:Boolean(h.input_contains_model_estimates),q_conditional_on_completed_field:Boolean(h.q_is_conditional_on_completed_field)});});
  download(`abu_dhabi_gi_star_${state.mapKey}_${state.target}_${state.distance}km.csv`,csv(rows));
}
function renderMapMethods(){
  const meta=mapAssets().metadata||{};
  $('#building-note').textContent=fullBuildingContext().metadata?.display_note||'Official source footprints with estimated heights; coverage and loading status appear with the municipality controls.';
  $('#hotspot-method-note').textContent='Getis–Ord Gi* uses binary 2, 3 or 5 km weights in UTM40N, including the focal cell, and requires at least eight eligible neighbours. Primary historical maps use observed LST only. The two period-average products offer observed-input and explicitly model-assisted fields; their q values are conditional on the completed field and do not propagate model uncertainty. Two-sided normal p values receive per-map Benjamini–Hochberg correction. Untested cells have no cluster class and remain distinct from non-significant cells. Results are exploratory. The analysis was rebuilt over the full official Emirate boundary. Marine water has no terrestrial value.';
  $('#buildings-method-note').textContent=fullBuildingContext().metadata?.method_note||'Building footprints are downloaded from the official Abu Dhabi spatial data service across the three available municipality polygons. Display geometry is clipped by municipality. Heights use recorded floors multiplied by an assumed 3 m, or an explicitly identified 9 m fallback. These are illustrative geometry, not surveyed heights. Building inventory completeness and currentness beyond the published source are not independently established.';
  $('#imagery-method-note').textContent='Satellite basemap: Esri World Imagery. Online high-zoom tiles are used with provider attribution; native imagery resolution and acquisition date vary. Two explicitly exported context images provide a local fallback. No bulk tile cache or blocked OpenStreetMap tile requests are used.';
  $('#recovery-method-note').textContent=repairData().metadata?.method_note||'Full-Emirate MOD11A2 and MOD13A1 observations are independently screened before June–August aggregation. WorldCover2021 provides terrestrial support; marine water is excluded. Multi-year means require at least12accepted summers. New regional Random Forest reconstructions use five20km spatial-block folds with a5km exclusion buffer. Models are displayed only when global, urban and mixed-coast RMSE gates pass (2K LST;0.05NDVI). Source observations, model estimates, accepted-year counts and empirical validation-error radii remain separate. Historical series use a fixed common observed footprint; models do not enter those trends. Static land context does not reconstruct historical coastlines.';
}

function exportSentinelGrid(){
  const product=repairData().sentinel_ndvi,g=product?.grid;if(!g)return;
  const b=g.bounds,rows=g.ndvi.map((value,i)=>({longitude:b[0]+(i%g.width+.5)*(b[2]-b[0])/g.width,latitude:b[3]-(Math.floor(i/g.width)+.5)*(b[3]-b[1])/g.height,period:'June-August 2024',source:'Sentinel-2 L2A independent optical product',ndvi:value,accepted_scenes:g.observations?.[i],months_observed:g.months_observed?.[i],is_model_estimate:false}));
  download('abu_dhabi_sentinel2_observed_ndvi_2024.csv',csv(rows));
}

function exportCurrentSurfaceGrid(){
  const original=observedGrid(),shown=displayGrid();if(!original||!shown)return toast('Choose an available map first.');
  const target=state.layer==='ndvi'?'ndvi':state.target,b=shown.bounds,support=repairData().analysis_support_mask||[];
  const rows=(shown[target]||[]).map((value,i)=>({
    longitude:b[0]+(i%shown.width+.5)*(b[2]-b[0])/shown.width,
    latitude:b[3]-(Math.floor(i/shown.width)+.5)*(b[3]-b[1])/shown.height,
    period:state.mapKey,layer:state.layer,target,units:target==='ndvi'?'NDVI':'degrees Celsius',
    observed_value:original[target]?.[i]??null,displayed_value:value??null,
    source_type:shown.estimated_flags?.[i]?'model_estimate':Number.isFinite(original[target]?.[i])?'satellite_observation':'no_value',
    is_model_estimate:Boolean(shown.estimated_flags?.[i]),
    quality_class:target==='ndvi'?original.source_flags?.[i]??0:original[target+'_quality_class']?.[i]??0,
    accepted_years:original[target+'_valid_years']?.[i]??original.valid_years?.[i]??null,period_years:state.mapKey==='mean_all'?23:state.mapKey==='baseline'?19:1,minimum_years_for_observed_mean:['mean_all','baseline'].includes(state.mapKey)?12:null,
    in_land_coastal_support:Boolean(support[i]),
    cv90_error_radius:shown.estimated_flags?.[i]?shown.model_uncertainty?.[i]??null:null
  })).filter((row,i)=>support[i]);
  download(`abu_dhabi_${state.layer}_${state.mapKey}_${target}.csv`,csv(rows));
}
