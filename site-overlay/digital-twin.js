(function(){'use strict';
const C=window.ADUCTCore,R=window.AD_UCT_REGISTRY;
const q=id=>document.getElementById(id),html=esc;
const T={route:'overview',ready:false,map:null,mapReady:false,mapLoadPromise:null,token:0,tool:null,points:[],box:null,historyBox:null,A:null,B:null,grid:null,specA:null,specB:null,left:'',right:'',sarCache:new Map(),sarRequest:null,sensors:[],insar:null,selection:null,renderTimer:null,mask:null};
const descriptions={
 common:['Abu Dhabi map explorer','Choose a layer, then select a location to see its value and source.'],
 satellite:['Historical maps','Explore surface heat, vegetation and heat clusters by year and time of day.'],
 climate:['Climate projections','Compare regional air warming and modelled surface heat across pathways and periods.'],
 radar:['Ground motion','Explore preliminary Sentinel-1 estimates of motion along the satellite’s line of sight.'],
 validation:['Model validation','Compare model estimates with held-out satellite observations from 2019–2024.'],
 laboratory:['Scenario comparison','Use the slider to compare two scenarios at the same location.'],
 sources:['Data and methods','Review the datasets, methods and limits behind each map.'],
 overview:['Abu Dhabi digital twin','Explore historical observations, future scenarios and research evidence.']
};
function status(label){q('twin-current-status').textContent=label;}
function finite(v){return Number.isFinite(v);}
function wait(fn){return new Promise(resolve=>{let n=0;const timer=setInterval(()=>{if(fn()||++n>100){clearInterval(timer);resolve();}},50);});}
function saveJSON(name,obj){download(name,JSON.stringify(obj,null,2),'application/json');}
function statsHTML(items){return items.map(([name,value,unit])=>`<div><strong>${html(value)}${unit?` <small>${html(unit)}</small>`:''}</strong><span>${html(name)}</span></div>`).join('');}
function baseIndices(){return data.regional_index.support_indices;}
function selectedIndices(g,box,{municipal=false}={}){const list=g.width===data.regional_index.width&&g.height===data.regional_index.height?baseIndices():g.indices||[];if(!box&&!municipal)return Array.from(list);return Array.from(list).filter(i=>{const p=cellCoordinates(g,i);return(!box||(p[0]>=box[0]&&p[0]<=box[2]&&p[1]>=box[1]&&p[1]<=box[3]))&&(!municipal||pointInCurrentMunicipality(p));});}
function cellCoordinates(g,i){const b=g.bounds;return[b[0]+(i%g.width+.5)*(b[2]-b[0])/g.width,b[3]-(Math.floor(i/g.width)+.5)*(b[3]-b[1])/g.height];}
function areaWeights(indices){const index=data.regional_index;return indices.map(i=>index.support_weights[index.support_lookup[i]]||0);}
function renderOverview(){
 const g=currentMap()?.grid,indices=baseIndices(),weights=areaWeights(indices);
 const day=g?C.weightedStats(g.day,indices,weights):{mean:null},night=g?C.weightedStats(g.night,indices,weights):{mean:null};
 const ndvi=data.vegetation.maps.find(m=>m.key===state.mapKey)?.grid?.ndvi,veg=ndvi?C.weightedStats(ndvi,indices,weights):{mean:null};
 q('twin-overview-metrics').innerHTML=metric('Daytime observed mean',f(day.mean,1),'°C',mapPeriodLabel(currentMap()))+metric('Nighttime observed mean',f(night.mean,1),'°C','Available observed cells; respective support')+metric('Observed vegetation',f(veg.mean,3),'NDVI','Unitless; respective observed support')+metric('Thermal record','23','summers','June–August 2002–2024',true);
 q('twin-evidence-list').innerHTML=[['Thermal and vegetation maps','Observed + flagged estimates'],['Historical Gi* clusters','FDR-corrected, observed option'],['Future LST','Conditional fixed-landscape scenario'],['Municipality radar comparison','Backscatter only; VH QC flagged'],['Deformation and field validation','Research pending']].map(([a,b])=>`<li><span>${a}</span><strong>${b}</strong></li>`).join('');
 q('twin-maturity-list').innerHTML=[['Historical representation','Implemented'],['Satellite refresh','Manual pipeline'],['Field observations','Import ready; no bundled data'],['Predictive validation','Historical tests; future pending'],['Scenario support','Conditional + sensitivity only']].map(([a,b])=>`<li><span>${a}</span><strong>${b}</strong></li>`).join('');
 q('twin-scenario-summary').querySelector('tbody').innerHTML=['ssp245','ssp585'].map(s=>{const rec=futureLstIndex().records.find(r=>r.algorithm==='xgboost'&&r.scenario===s&&r.period==='2050');return`<tr><td>${s==='ssp245'?'SSP2-4.5':'SSP5-8.5'}</td><td>+${f(rec?.summary.day.change_c,2)} °C</td><td>+${f(rec?.summary.night.change_c,2)} °C</td><td>Conditional estimate</td></tr>`;}).join('');
}
function renderRegistry(){q('twin-registry-table').innerHTML='<table><thead><tr><th>Dataset / component</th><th>Period / support</th><th>Status</th><th>Units</th></tr></thead><tbody>'+R.sources.map(s=>`<tr><td>${s.url?`<a href="${html(s.url)}" target="_blank" rel="noreferrer">${html(s.name)}</a>`:html(s.name)}</td><td>${html([s.period,s.native_support].filter(Boolean).join(' · '))}</td><td>${html(s.status.replaceAll('_',' '))}</td><td>${html(s.units||'Pending')}</td></tr>`).join('')+'</tbody></table>';}
const originalSwitch=switchView;
switchView=function(view){return openRoute(view);};
function openRoute(view){
 if(!descriptions[view])view='overview';
 if(view==='laboratory'&&T.route!=='laboratory')disposeMap();
 T.route=view;T.token++;T.tool=null;T.points=[];q('twin-swipe-overlay').hidden=view!=='laboratory';q('twin-swipe-handle').hidden=true;
 const legacy=['satellite','climate','validation'].includes(view);
 document.querySelector('.selection-strip').hidden=!legacy;
 q('twin-registry').hidden=view!=='sources';q('twin-workbench').hidden=!['radar','laboratory'].includes(view);
 document.querySelector('.municipality-context-controls').hidden=!legacy;
 document.querySelector('.map-colour-control').hidden=!legacy;
 q('climate-map-filters').hidden=view==='validation';
 if(view==='validation'){state.climateMeasure='validation';q('climate-measure').value='validation';originalSwitch('climate');q('climate-measure').closest('.control-field').hidden=true;}
 else if(view==='satellite'||view==='climate'){if(view==='climate'&&state.climateMeasure==='validation'){state.climateMeasure='air';q('climate-measure').value='air';}q('climate-measure').closest('.control-field').hidden=false;originalSwitch(view);}
 else{state.view=view;document.querySelectorAll('.view').forEach(el=>{el.hidden=el.id!==view+'-view';el.setAttribute('aria-hidden',String(el.hidden));});q('sat-controls').hidden=true;q('climate-controls').hidden=true;q('selection-summary')?.parentElement?.classList.contains('selection-banner');}
 document.querySelectorAll('.nav-item').forEach(b=>{b.classList.toggle('active',b.dataset.view===view);b.setAttribute('aria-current',b.dataset.view===view?'page':'false');});
 q('page-title').textContent=descriptions[view][0];
 q('page-subtitle').textContent=descriptions[view][1];
 q('download-current').hidden=!legacy;
 if(view==='overview'){renderOverview();status('Archived satellite evidence · conditional scenarios · validation pending');}
 if(view==='sources'){renderSources();renderMapMethods();renderRegistry();status('Source registry and explicit scientific limitations');}
 if(view==='satellite'){status((state.gapEstimates?'Observations + identified estimates':'Observed input')+' · '+mapPeriodLabel(currentMap()));setTimeout(refreshAreaStatistics,350);}
 if(view==='climate')status(state.climateMeasure==='air'?'Conditional regional climate · native 0.25° support':'Conditional surface scenario · fixed landscape');
 if(view==='validation')status('Held-out 2019–2024 MODIS targets · previously observed locations');
 if(view==='laboratory'){
   document.querySelector('[data-workbench-host="laboratory"]').appendChild(q('twin-workbench'));q('twin-workbench').hidden=false;
   renderLaboratory();
 }else{
   disposeMap();
   q('twin-workbench').hidden=true;
   if(view==='common'){status(q('common-grid-scope').textContent);window.AbuDhabiCommonGrid?.open();window.AbuDhabiWeather?.open();}
   if(view==='radar'){
     status('Abu Dhabi urban core · Sentinel-1 ground motion screening');
     window.AbuDhabiLosMap?.boot(basemapDefinition());
   }
 }
 if(window.innerWidth<=900)document.body.classList.add('twin-collapsed');
 updateMenu();window.scrollTo?.({top:0,behavior:'smooth'});
 return view;
}
function updateMenu(){q('twin-menu').setAttribute('aria-expanded',String(!document.body.classList.contains('twin-collapsed')));}
function disposeMap(){if(T.map){municipalMapContexts.delete(T.map);T.map.remove();T.map=null;T.mapReady=false;}T.mapLoadPromise=null;T.A=null;T.B=null;T.grid=null;T.sarCache.clear();}
async function ensureMap(bounds){
 if(T.map){T.map.resize();if(T.mapLoadPromise)await T.mapLoadPromise;return T.map;}
 if(!window.maplibregl){q('twin-map').innerHTML='<p class="twin-empty">Local MapLibre files are unavailable. Keep the complete dist folder together.</p>';throw Error('Map renderer unavailable');}
 const base=basemapDefinition(),sources={},layers=[{id:'background',type:'background',paint:{'background-color':'#142b3a'}}];
 for(const[i,item]of(mapAssets().fallback_images||[]).entries()){sources['fallback'+i]={type:'image',url:item.data_url,coordinates:imageCoordinates(item.bounds)};layers.push({id:'fallback'+i,type:'raster',source:'fallback'+i});}
 sources.imagery={type:'raster',tiles:base.tiles,tileSize:256,maxzoom:base.maxzoom,attribution:base.attribution};layers.push({id:'imagery',type:'raster',source:'imagery'});
 T.map=new maplibregl.Map({container:'twin-map',style:{version:8,sources,layers},center:[54.4,24.2],zoom:7,maxZoom:22,dragRotate:false,pitchWithRotate:false,maxPitch:T.route==='laboratory'?65:0,touchPitch:false,renderWorldCopies:false,pixelRatio:1,maxTileCacheSize:24,maxTileCacheZoomLevels:1,antialias:false,attributionControl:true});
 T.map.touchZoomRotate?.disableRotation?.();T.map.addControl(new maplibregl.NavigationControl(),'top-left');T.map.addControl(new maplibregl.FullscreenControl({container:q('twin-workbench')}),'top-right');T.map.addControl(new maplibregl.ScaleControl({unit:'metric'}));
 const created=T.map;let imageryWarned=false;
 created.on('move',positionSwipeHandle);created.on('resize',positionSwipeHandle);created.on('click',handleWorkbenchClick);created.on('error',e=>{if(e.sourceId==='imagery'&&!imageryWarned){imageryWarned=true;q('twin-map-subtitle').textContent+=' · online imagery unavailable; local context retained';}});
 T.mapLoadPromise=new Promise(resolve=>created.on('load',()=>{if(T.map!==created){resolve();return;}T.mapReady=true;created.addSource('outline',{type:'geojson',data:data.geography.emirate});created.addLayer({id:'outline',type:'line',source:'outline',paint:{'line-color':'#74e4ce','line-width':1.4}});resolve();}));
 await T.mapLoadPromise;if(T.map!==created)return null;
 const overview=()=>[[bounds[0],bounds[1]],[bounds[2],bounds[3]]];
 if(T.route==='laboratory'){
   registerMunicipalityMap(created,'laboratory',{overview,before:'outline'});
   if(state.perspective==='2d')fitContextArea(created);
 }else created.fitBounds(overview(),{padding:40,duration:0});
 return created;
}
function loadLocalScript(src,ready){return new Promise((resolve,reject)=>{const s=document.createElement('script');s.src=src;s.onload=()=>{s.remove();if(ready())resolve();else reject(Error('Dataset registration missing'));};s.onerror=()=>{s.remove();reject(Error('Local dataset file unavailable: '+src));};document.head.appendChild(s);});}
function ensureSAR(){if(window.AD_UCT_SAR)return Promise.resolve(window.AD_UCT_SAR);if(!T.sarRequest)T.sarRequest=loadLocalScript('data/twin/sar-municipality.js',()=>window.AD_UCT_SAR).then(()=>window.AD_UCT_SAR).catch(e=>{T.sarRequest=null;throw e;});return T.sarRequest;}
function sarField(key){if(T.sarCache.has(key))return T.sarCache.get(key);const g=window.AD_UCT_SAR.grid,spec=g.fields[key];if(!spec)return null;const bytes=Uint8Array.from(atob(spec.base64),c=>c.charCodeAt(0));const raw=new Int16Array(bytes.buffer);const array=new Float32Array(g.width*g.height).fill(NaN);for(let j=0;j<g.indices.length;j++)if(raw[j]!==spec.missing)array[g.indices[j]]=raw[j]*spec.scale;T.sarCache.set(key,array);while(T.sarCache.size>2)T.sarCache.delete(T.sarCache.keys().next().value);return array;}
async function maskImage(){if(T.mask)return T.mask;T.mask=await new Promise((resolve,reject)=>{const im=new Image();im.onload=()=>resolve(im);im.onerror=reject;im.src=window.ABU_DHABI_LAND_ALPHA.png_data_uri;});return T.mask;}
function colorValue(v,spec){if(!finite(v))return[0,0,0,0];return[...interpolateColor(Math.max(0,Math.min(1,(v-spec.low)/(spec.high-spec.low))),spec.colors),255];}
function plainScale(low,high,colors,unit='°C'){return{low,high,colors,unit};}
const GREY=[[0,0,0],[255,255,255]],DIVERGE=[[5,48,97],[67,147,195],[247,247,247],[214,96,77],[103,0,31]];
async function paintWorkbench(){
 if(!T.mapReady||!T.grid||!T.A)return;
 const paintToken=T.token,paintMap=T.map;const g=T.grid,canvas=document.createElement('canvas');canvas.width=g.width;canvas.height=g.height;const ctx=canvas.getContext('2d'),image=ctx.createImageData(g.width,g.height),split=Number(q('twin-swipe').value)/100*g.width;
 for(let i=0;i<T.A.length;i++){const useRight=T.route==='laboratory'&&i%g.width>=split;image.data.set(colorValue(useRight?T.B[i]:T.A[i],useRight?T.specB:T.specA),i*4);}ctx.putImageData(image,0,0);
 let draw=canvas;
 if(T.route==='laboratory'){
   const alpha=await maskImage();draw=document.createElement('canvas');draw.width=g.width*2;draw.height=g.height*2;const out=draw.getContext('2d');out.imageSmoothingEnabled=false;out.drawImage(canvas,0,0,draw.width,draw.height);out.globalCompositeOperation='destination-in';out.drawImage(alpha,0,0,draw.width,draw.height);canvas.width=0;canvas.height=0;
 }
 if(paintToken!==T.token||paintMap!==T.map){draw.width=0;draw.height=0;return;}const texture={url:encodeContextRaster(draw,g.bounds),coordinates:imageCoordinates(g.bounds)};
 if(!T.mapReady)return;
 const source=T.map.getSource('analysis');if(source)source.updateImage(texture);else{T.map.addSource('analysis',{type:'image',...texture});T.map.addLayer({id:'analysis',type:'raster',source:'analysis',paint:{'raster-opacity':T.route==='radar'?Number(q('twin-sar-opacity').value)/100:.88,'raster-resampling':'nearest','raster-fade-duration':0}},T.route==='laboratory'?'laboratory-building-extrusions':'outline');}
 const geo=T.route==='radar'?window.AD_UCT_SAR.boundary:data.geography.emirate;T.map.getSource('outline').setData(geo);
 if(T.route==='laboratory'){
   const lng=g.bounds[0]+(g.bounds[2]-g.bounds[0])*Number(q('twin-swipe').value)/100;const line={type:'Feature',properties:{},geometry:{type:'LineString',coordinates:[[lng,g.bounds[1]],[lng,g.bounds[3]]]}};
   if(T.map.getSource('split'))T.map.getSource('split').setData(line);else{T.map.addSource('split',{type:'geojson',data:line});T.map.addLayer({id:'split',type:'line',source:'split',paint:{'line-color':'#fff','line-width':2,'line-dasharray':[3,2]}});}
 }else if(T.map.getLayer('split')){T.map.removeLayer('split');T.map.removeSource('split');}
 if(T.route==='laboratory')T.map.setPaintProperty('analysis','raster-opacity',activeOverlayOpacity(.88));
 positionSwipeHandle();paintLegend();paintSelection(T.map,T.box);paintImportedLayers();
}
function positionSwipeHandle(){
 const visible=T.route==='laboratory'&&T.mapReady&&T.grid&&T.A;q('twin-swipe-overlay').hidden=!visible;q('twin-swipe-handle').hidden=true;if(!visible)return;
 q('twin-swipe-left').textContent=T.left;q('twin-swipe-right').textContent=T.right;
 const g=T.grid,lng=g.bounds[0]+(g.bounds[2]-g.bounds[0])*Number(q('twin-swipe').value)/100;
 const point=T.map.project?.([lng,(g.bounds[1]+g.bounds[3])/2]),width=q('twin-map').clientWidth;
 if(state.perspective==='2d'&&point&&finite(point.x)&&point.x>=0&&point.x<=width){q('twin-swipe-handle').style.left=point.x+'px';q('twin-swipe-handle').hidden=false;}
}
function scheduleSwipePaint(){positionSwipeHandle();if(T.swipeTimer)return;T.swipeTimer=setTimeout(()=>{T.swipeTimer=null;paintWorkbench();},45);}
function bindMapSwipe(){
 const handle=q('twin-swipe-handle');let pointer=null;
 handle.addEventListener('pointerdown',e=>{if(e.button!==0)return;e.preventDefault();e.stopPropagation();pointer=e.pointerId;handle.setPointerCapture?.(pointer);});
 handle.addEventListener('pointermove',e=>{if(pointer!==e.pointerId||!T.map||!T.grid)return;e.preventDefault();const rect=q('twin-map').getBoundingClientRect(),x=Math.max(0,Math.min(rect.width,e.clientX-rect.left)),point=T.map.unproject?.([x,rect.height*.44]);if(!point||!finite(point.lng))return;const b=T.grid.bounds;q('twin-swipe').value=Math.max(0,Math.min(100,(point.lng-b[0])/(b[2]-b[0])*100));scheduleSwipePaint();});
 const finish=e=>{if(pointer!==e.pointerId)return;handle.releasePointerCapture?.(pointer);pointer=null;};handle.addEventListener('pointerup',finish);handle.addEventListener('pointercancel',finish);
 handle.addEventListener('click',e=>{e.preventDefault();e.stopPropagation();q('twin-swipe').focus();});
 for(const event of ['pointerdown','click','dblclick','wheel'])q('twin-swipe-overlay').addEventListener(event,e=>e.stopPropagation());
}
function legendPart(label,s){return`<div><strong>${html(label)}</strong> · ${html(s.unit)}<div class="twin-gradient" style="background:linear-gradient(90deg,${s.colors.map(c=>'rgb('+c.join(',')+')').join(',')})"></div><div class="twin-ticks"><span>${f(s.low,1)}</span><span>${f((s.low+s.high)/2,1)}</span><span>${f(s.high,1)}</span></div></div>`;}
function paintLegend(){q('twin-map-legend').innerHTML=legendPart(T.route==='radar'?q('twin-sar-layer').selectedOptions[0].text:T.left,T.specA)+(T.route==='laboratory'&&(T.specA.low!==T.specB.low||T.specA.high!==T.specB.high)?legendPart(T.right,T.specB):'')+'<p class="twin-muted">Endpoint colours include out-of-range values. Click for exact values. '+(T.route==='radar'?'~300 m display sampling of 100 m regional backscatter.':'~1 km LST support. Shared legend unless separate day/night ranges are shown.')+'</p>';}
async function renderRadar(){
 const token=++T.token;status('Observed-derived SAR backscatter · Municipality only · displacement pending');
 q('twin-map-title').textContent='Abu Dhabi Municipality radar comparison';q('twin-map-subtitle').textContent='Sampled summer dates, 2020 and 2024 · 100 m analysis · same orbit per pixel';
 try{const sar=await ensureSAR();if(token!==T.token||T.route!=='radar')return;const key=q('twin-sar-layer').value;T.grid=sar.grid;
   if(key==='vv_common_count'){const a=sarField('vv_2020_count'),b=sarField('vv_2024_count');T.A=Float32Array.from(a,(v,i)=>finite(v)&&finite(b[i])?Math.min(v,b[i]):NaN);}else T.A=sarField(key);
   T.B=null;T.left=q('twin-sar-layer').selectedOptions[0].text;T.right='';
   T.specA=key==='vv_common_count'?plainScale(4,6,[[255,225,134],[67,165,166],[26,75,115]],'dates'):key.includes('change')?plainScale(-6,6,DIVERGE,'dB'):plainScale(key.startsWith('vv')?-21:-27,key.startsWith('vv')?-4:-9,GREY,'dB');T.specB=T.specA;
   q('twin-radar-metrics').innerHTML=metric('Mapped terrestrial area',f(sar.metadata.land_area_approx_km2,0),'km²','Static land mask; marine water excluded')+metric('Valid radar coverage',f(sar.metadata.common_valid_land_percent,0),'%','≥4 distinct dates in each year')+metric('Downloaded image subsets',String(sar.metadata.asset_count),'','VV/VH; adjacent slices are not extra dates')+metric('Median VV change',(sar.metadata.statistics.vv.change_db.median>=0?'+':'')+f(sar.metadata.statistics.vv.change_db.median,2),'dB','2024 minus 2020 · native paired cells');
   q('twin-sar-warning').textContent=key==='vv_common_count'?'Observation support = the smaller distinct-date count in 2020 and 2024 at each land cell. At least four dates are required in both years. Counts describe sampling support, not change significance or measurement accuracy.':key.startsWith('vh')?'VH is a QC diagnostic. Rectangular banding suggests unresolved acquisition or processing effects. Do not interpret the bands as confirmed physical change.':'VV is an exploratory surface-backscatter comparison. Moisture, vegetation, roughness, geometry and processing can affect the signal. No deformation or causal surface change is established.';
   const stats=sar.metadata.statistics;
   q('twin-sar-summary').innerHTML=['vv','vh'].map(pol=>`<tr><td>${pol.toUpperCase()}${pol==='vh'?' · QC diagnostic':''}</td><td>${f(stats[pol]['2020_db'].median,2)}</td><td>${f(stats[pol]['2024_db'].median,2)}</td><td>${f(stats[pol].change_db.median,2)}</td><td>${f(stats[pol]['2020_count'].min,0)}–${f(stats[pol]['2020_count'].max,0)} / ${f(stats[pol]['2024_count'].min,0)}–${f(stats[pol]['2024_count'].max,0)}</td></tr>`).join('');
   await ensureMap(T.grid.bounds);if(token!==T.token)return;await paintWorkbench();
 }catch(e){status('Radar layer unavailable');q('twin-map-readout').textContent=e.message;}
}
async function renderLaboratory(){
 const token=++T.token,mode=q('twin-lab-mode').value,target=q('twin-lab-target').value,model=q('twin-lab-model').value,period=q('twin-lab-period').value;
 status(mode==='sensitivity'?'Exploratory sensitivity · explicit 1 K/K response':mode==='historical'?'Historical observations · separate day/night scales':'Conditional fixed-landscape scenarios · future validation pending');
 for(const id of['twin-lab-model-label','twin-lab-target-label','twin-lab-period-label','twin-lab-field-label'])q(id).hidden=mode==='historical';q('twin-sensitivity-controls').hidden=mode!=='sensitivity';
 q('twin-map-readout').textContent='Loading archived grids…';
 try{
   if(mode==='historical'){await window.ensureRegionalPeriod('baseline');if(token!==T.token)return;const m=data.satellite.maps.find(m=>m.key==='baseline');T.grid=m.grid;T.A=m.grid.day;T.B=m.grid.night;T.left='Observed daytime, 2002–2020';T.right='Observed nighttime, 2002–2020';T.specA=plainScale(35,62,mapPalettes.thermal);T.specB=plainScale(25,40,mapPalettes.thermal);T.scenarioExport={mode,period:'2002–2020JJA',status:'satellite_observed',scales:'Separate daytime and nighttime ranges'};q('twin-lab-assumptions').textContent='Observed summer baseline. Daytime and nighttime have separate colour scales. Unsupported cells remain empty. The contrast is not an urban heat-island intensity.';}
   else{
     const keys=mode==='sensitivity'?[model+'_'+q('twin-lab-pathway').value+'_'+period]:[model+'_ssp245_'+period,model+'_ssp585_'+period];
     const records=await Promise.all(keys.map(loadFutureLst));if(token!==T.token||T.route!=='laboratory')return;
     T.grid=records[0].grid;const field=q('twin-lab-field').value;T.A=records[0].grid[target][field];
     if(mode==='sensitivity'){const delta=Number(q('twin-air-delta').value);T.B=C.sensitivity(T.A,delta);T.left='Archived '+(q('twin-lab-pathway').value==='ssp245'?'SSP2-4.5':'SSP5-8.5');T.right='Additional '+(delta>=0?'+':'')+f(delta,1)+' °C air warming';}
     else{T.B=records[1].grid[target][field];T.left='SSP2-4.5';T.right='SSP5-8.5';}
     const scale=mapScale(field==='change'?'change':'lst',[...T.A,...T.B],{target,mode:'local'});T.specA=T.specB=plainScale(scale.low,scale.high,scale.colors);
     const ood=records.map(r=>r.summary[target].ood_percent);
     q('twin-lab-assumptions').textContent='Fixed land cover and baseline vegetation. Additive air response assumes 1 K/K. '+(mode==='sensitivity'?'The slider adds ΔTair to the archived field without retraining the model. ':'')+'Historical validation does not establish future accuracy. Forcing outside historical training range: '+ood.map(v=>f(v,0)+'%').join(' / ')+'.';
     T.scenarioExport={mode,algorithm:model,target,field,period,records:keys,additional_air_warming_c:mode==='sensitivity'?Number(q('twin-air-delta').value):0,assumptions:['Fixed land cover','Fixed baseline NDVI','Additive1K/Kairwarming','Futureaccuracyunverified'],status:mode==='sensitivity'?'exploratory_user_assumption':'conditional_scenario',forcing_ood_percent:ood};
   }
   if(token!==T.token)return;T.box=null;q('twin-left-label').textContent=T.left;q('twin-right-label').textContent=T.right;q('twin-map-title').textContent=mode==='historical'?'Observed day–night comparison':mode==='sensitivity'?'Additional air-warming sensitivity':'Conditional surface-temperature comparison';q('twin-map-subtitle').textContent=mode==='historical'?'June–August 2002–2020 · observed inputs':`${period==='2050'?'2041–2060':period==='2030'?'2021–2040':'2081–2100'} · ${target==='day'?'daytime':'nighttime'} · ${model}`;
   await ensureMap(T.grid.bounds);if(token!==T.token)return;await paintWorkbench();refreshWorkbenchStats();q('twin-map-readout').textContent='Click a land cell for both values. Swipe changes the geographic longitude split.';
 }catch(e){q('twin-map-readout').textContent=e.message;status('Comparison could not load');}
}
function refreshWorkbenchStats(){if(!T.A||!T.B||!T.grid)return;const ids=selectedIndices(T.grid,T.box),weights=areaWeights(ids),a=C.weightedStats(T.A,ids,weights),b=C.weightedStats(T.B,ids,weights);let total=0,diff=0,n=0;for(let j=0;j<ids.length;j++){const i=ids[j];if(finite(T.A[i])&&finite(T.B[i])){diff+=(T.B[i]-T.A[i])*weights[j];total+=weights[j];n++;}}q('twin-lab-stats').innerHTML=statsHTML([['Left supported mean',f(a.mean,2),'°C'],['Right supported mean',f(b.mean,2),'°C'],['Right − left, paired cells',f(total?diff/total:null,2),'°C'],['Paired grid cells',n.toLocaleString(),'']]);T.selection={box:T.box,left:a,right:b,paired_cells:n,paired_difference_c:total?diff/total:null};}
function cellIndex(g,p){const c=Math.floor((p[0]-g.bounds[0])/(g.bounds[2]-g.bounds[0])*g.width),r=Math.floor((g.bounds[3]-p[1])/(g.bounds[3]-g.bounds[1])*g.height);return c>=0&&r>=0&&c<g.width&&r<g.height?r*g.width+c:-1;}
function handleWorkbenchClick(e){const p=[e.lngLat.lng,e.lngLat.lat];if(T.tool){toolClick(p,T.map,false);return;}if(!T.grid||!T.A)return;const i=cellIndex(T.grid,p);if(i<0||!finite(T.A[i])){q('twin-map-readout').textContent='No supported land value at this location.';return;}let text=`${p[0].toFixed(4)}°E, ${p[1].toFixed(4)}°N · ${T.left}: ${f(T.A[i],2)} ${T.specA.unit}`;if(T.B&&finite(T.B[i]))text+=` · ${T.right}: ${f(T.B[i],2)} ${T.specB.unit}`;if(T.route==='radar'){const pol=q('twin-sar-layer').value.slice(0,2);text+=` · Dates2020/2024: ${f(sarField(pol+'_2020_count')[i],0)} / ${f(sarField(pol+'_2024_count')[i],0)}. Nearest100m source sampled on~300m display. No displacement measured.`;}q('twin-map-readout').textContent=text;}
function rectangleFeature(box){return{type:'Feature',properties:{selection:'grid-centre rectangle'},geometry:{type:'Polygon',coordinates:[[[box[0],box[1]],[box[2],box[1]],[box[2],box[3]],[box[0],box[3]],[box[0],box[1]]]]}};}
function paintSelection(target,box){if(!target||!target.isStyleLoaded?.())return;const content={type:'FeatureCollection',features:box?[rectangleFeature(box)]:[]};if(target.getSource('twin-selection'))target.getSource('twin-selection').setData(content);else{target.addSource('twin-selection',{type:'geojson',data:content});target.addLayer({id:'twin-selection',type:'line',source:'twin-selection',paint:{'line-color':'#65ffe0','line-width':2,'line-dasharray':[3,2]}});}}
function startTool(mode,historical){T.tool=mode;T.points=[];T.toolHistorical=historical;const target=historical?map:T.map;if(!target)return toast('Wait for the map to load.');target.getCanvas().style.cursor='crosshair';status(mode==='box'?'Select two opposite corners on the map.':'Select two points to measure great-circle distance.');}
function toolClick(p,target,historical){T.points.push(p);if(T.points.length<2){status('First point selected. Choose the second point.');return;}const[a,b]=T.points;if(T.tool==='measure'){const distance=C.haversine(a,b);const text='Great-circle distance: '+f(distance,2)+' km. This is horizontal map distance.';if(historical)q('twin-area-note').textContent=text;else q('twin-map-readout').textContent=text;status(text);}else{const box=[Math.min(a[0],b[0]),Math.min(a[1],b[1]),Math.max(a[0],b[0]),Math.max(a[1],b[1])];if(historical){T.historyBox=box;refreshAreaStatistics();}else{T.box=box;if(T.route==='laboratory')refreshWorkbenchStats();else{const ids=selectedIndices(T.grid,box),v=ids.map(i=>T.A[i]).filter(finite);q('twin-map-readout').textContent=v.length?`${v.length.toLocaleString()} sampled display cells · unweighted mean ${f(v.reduce((a,b)=>a+b,0)/v.length,2)} ${T.specA.unit}. Display-cell summary, not native100m area statistics.`:'No supported radar display cells in the selection.';}}paintSelection(target,box);status('Rectangle selected. Statistics use supported grid-cell centres.');}T.tool=null;T.points=[];target.getCanvas().style.cursor='';}
function clearTool(historical){T.tool=null;T.points=[];if(historical){T.historyBox=null;paintSelection(map,null);refreshAreaStatistics();}else{T.box=null;paintSelection(T.map,null);if(T.route==='laboratory')refreshWorkbenchStats();}status('Selection cleared.');}
function refreshAreaStatistics(){
 if(!data||!currentMap()?.grid)return;const m=currentMap(),g=m.grid,ids=selectedIndices(g,T.historyBox,{municipal:true}),weights=areaWeights(ids),day=C.weightedStats(g.day,ids,weights),night=C.weightedStats(g.night,ids,weights),veg=data.vegetation.maps.find(v=>v.key===m.key)?.grid?.ndvi,ndvi=veg?C.weightedStats(veg,ids,weights):{mean:null,n:0};
 q('twin-area-summary').innerHTML=statsHTML([['Observed daytime mean',f(day.mean,2),'°C'],['Observed nighttime mean',f(night.mean,2),'°C'],['Observed NDVI mean',f(ndvi.mean,3),''],['Supported land selected',f(weights.reduce((a,b)=>a+b,0),1),'km²']]);
 q('twin-area-note').textContent=`${mapPeriodLabel(m)} · ${scopeName()} · observed cells only. Valid day/night/NDVI counts: ${day.n.toLocaleString()} / ${night.n.toLocaleString()} / ${ndvi.n.toLocaleString()}. Each mean uses its own observed support; model gap estimates are excluded.`;
 refreshBaselineComparison();
 T.areaSummary={period:m.key,scope:scopeName(),box:T.historyBox,grid_centre_selection:true,source:'observed_only',day,night,ndvi};
 if(veg){const result=C.correlation(veg,g.day,ids);paintScatter(veg,g.day,ids);q('twin-scatter-note').textContent=`Pearson r=${finite(result.r)?f(result.r,3):'unavailable'} across ${result.n.toLocaleString()} observed paired cells. The display uses at most1,500deterministically selected points. Spatial dependence and landscape confounding remain. Correlation does not establish vegetation cooling.`;}
}
async function refreshBaselineComparison(){
 const request=(T.baselineToken||0)+1;T.baselineToken=request;const selected=currentMap();if(!selected?.grid)return;
 q('twin-baseline-note').textContent='Loading paired baseline observations…';
 try{await window.ensureRegionalPeriod('baseline');if(request!==T.baselineToken||currentMap()?.key!==selected.key)return;
 const baseline=data.satellite.maps.find(m=>m.key==='baseline'),ids=selectedIndices(selected.grid,T.historyBox,{municipal:true}),weights=areaWeights(ids),details={period:selected.key,baseline:'2002–2020',scope:scopeName(),source:'paired observed values only',fields:{}};
 const metrics=[];
 for(const [field,label,unit]of[['day','Daytime LST change','°C'],['night','Nighttime LST change','°C'],['ndvi','NDVI change','']]){
 const a=field==='ndvi'?data.vegetation.maps.find(v=>v.key===selected.key)?.grid?.ndvi:selected.grid[field],b=field==='ndvi'?data.vegetation.maps.find(v=>v.key==='baseline')?.grid?.ndvi:baseline.grid[field];let sum=0,area=0,n=0;
 if(a&&b)for(let j=0;j<ids.length;j++){const i=ids[j];if(finite(a[i])&&finite(b[i])&&weights[j]>0){sum+=(a[i]-b[i])*weights[j];area+=weights[j];n++;}}
 const value=area?sum/area:null;details.fields[field]={difference:value,paired_cells:n,paired_area_km2:area,unit};metrics.push([label,(finite(value)&&value>0?'+':'')+f(value,field==='ndvi'?3:2),unit]);}
 metrics.push(['Daytime paired land',f(details.fields.day.paired_area_km2,0),'km²']);T.baselineComparison=details;q('twin-baseline-stats').innerHTML=statsHTML(metrics);
 q('twin-baseline-note').textContent=mapPeriodLabel(selected)+' minus the 2002–2020 baseline · '+scopeName()+'. Each variable uses its own paired observed land support; model gap estimates are excluded. This comparison of period means is not a trend test. NDVI pairs: '+details.fields.ndvi.paired_cells.toLocaleString()+'.';
 }catch(e){q('twin-baseline-note').textContent='Baseline comparison unavailable: '+e.message;}
}
function paintScatter(x,y,ids){const paired=ids.filter(i=>finite(x[i])&&finite(y[i]));if(!paired.length){q('twin-lst-ndvi-scatter').textContent='No observed pairs for this area.';return;}const sample=paired.filter((_,j)=>j%Math.max(1,Math.ceil(paired.length/1500))===0),lo=Math.min(...sample.map(i=>x[i])),hi=Math.max(...sample.map(i=>x[i])),bot=Math.min(...sample.map(i=>y[i])),top=Math.max(...sample.map(i=>y[i]));const px=v=>60+(v-lo)/Math.max(hi-lo,.001)*570,py=v=>230-(v-bot)/Math.max(top-bot,1)*200;q('twin-lst-ndvi-scatter').innerHTML=`<svg viewBox="0 0 700 280" role="img" aria-label="Observed daytime LST versus NDVI"><path d="M60 20V230H650" fill="none" stroke="#8ca8bb"/>${sample.map(i=>`<circle cx="${px(x[i])}" cy="${py(y[i])}" r="2" fill="#68d9c2" opacity=".45"/>`).join('')}<text x="340" y="268">NDVI (unitless)</text><text x="8" y="16">Daytime LST (°C)</text><text x="45" y="245">${f(lo,2)}</text><text x="615" y="245">${f(hi,2)}</text><text x="10" y="230">${f(bot,1)}</text><text x="10" y="32">${f(top,1)}</text></svg>`;}
function exportComparison(){if(!T.A||!T.B)return;saveJSON('AD_UCT_scenario_assumptions.json',{project:R.project,created_utc:new Date().toISOString(),...T.scenarioExport,selection:T.selection,display_scale:{left:T.specA,right:T.specB},note:'Experimental scenario results; no calibrated vegetation/albedo/subsidence model.'});}
function exportWorkbenchGrid(){if(!T.grid||!T.A)return;const ids=selectedIndices(T.grid,T.box),g=T.grid;const rows=ids.filter(i=>finite(T.A[i])).map(i=>{const p=cellCoordinates(g,i);return{longitude:p[0],latitude:p[1],left_value:T.A[i],right_value:T.B&&finite(T.B[i])?T.B[i]:null,units:T.specA.unit,left_label:T.left,right_label:T.right,status:T.route==='radar'?'observed_derived_backscatter_not_deformation':T.scenarioExport?.status,native_support_m:T.route==='radar'?100:1000,display_sampling:T.route==='radar'?'~300mnearestdisplay':'native~1kmanalysis',...T.route==='laboratory'?{algorithm:T.scenarioExport.algorithm||'',period:T.scenarioExport.period,additional_air_warming_c:T.scenarioExport.additional_air_warming_c||0}: {}};});download('AD_UCT_comparison_grid.csv',csv(rows));}
function importStatus(id,message,error=false){q(id).textContent=message;q(id).classList.toggle('twin-pending',error);}
async function importSensors(file){if(!file)return;if(file.size>5_000_000)return importStatus('twin-sensor-status','CSV is larger than5MB.',true);try{const rows=C.parseCSV(await file.text());if(rows.length>50000)throw Error('Import at most50,000rows.');const result=C.validateSensors(rows);if(result.errors.length){importStatus('twin-sensor-status',`Import rejected: ${result.errors.length} invalid rows.\n`+result.errors.slice(0,8).map(e=>'Row'+e.row+': '+e.errors.join('; ')).join('\n'),true);return;}T.sensors=result.accepted;const names=[...new Set(T.sensors.map(r=>r.sensor_id+' / '+r.variable))];q('twin-sensor-series').innerHTML=names.map(n=>`<option>${html(n)}</option>`).join('');renderSensorSeries();paintImportedLayers();}catch(e){importStatus('twin-sensor-status',e.message,true);}}
function renderSensorSeries(){const selected=q('twin-sensor-series').value,rows=T.sensors.filter(r=>r.sensor_id+' / '+r.variable===selected).sort((a,b)=>Date.parse(a.timestamp)-Date.parse(b.timestamp)),good=rows.filter(r=>r.qc_flag==='good'&&finite(r.value));importStatus('twin-sensor-status',T.sensors.length?`${T.sensors.length} user-supplied records loaded locally. ${good.length}/${rows.length} good-QC records in this series. Imported values are not independently validated.`:'No genuine field observations loaded.');if(!good.length){q('twin-sensor-chart').innerHTML='<p class="twin-empty">No good-QC numeric observations for this series.</p>';return;}lineChart('#twin-sensor-chart',[{name:selected,color:'#61d4be',values:good.map(r=>r.value),labels:good.map(r=>r.timestamp)}],{unit:good[0].unit,yLabel:selected});}
async function importInSAR(file){if(!file)return;if(file.size>10_000_000)return importStatus('twin-insar-status','GeoJSON is larger than10MB.',true);try{const doc=C.validateInSAR(JSON.parse(await file.text()));T.insar=doc;importStatus('twin-insar-status',`${doc.features.length} user-supplied LOS features loaded. Reference and uncertainty fields present. Scientific accuracy and processing provenance remain unverified.`);paintImportedLayers();}catch(e){importStatus('twin-insar-status',e.message,true);}}
function paintImportedLayers(){const target=T.map;if(!T.mapReady||!target)return;const sensors={type:'FeatureCollection',features:[...new Map(T.sensors.map(r=>[r.sensor_id,{type:'Feature',properties:{sensor_id:r.sensor_id,status:'user_supplied'},geometry:{type:'Point',coordinates:[r.longitude,r.latitude]}}])).values()]};for(const[id,geo]of[['field-sensors',sensors],['imported-los',T.insar||{type:'FeatureCollection',features:[]}]]){if(target.getSource(id))target.getSource(id).setData(geo);else target.addSource(id,{type:'geojson',data:geo});}if(!target.getLayer('field-sensors'))target.addLayer({id:'field-sensors',type:'circle',source:'field-sensors',paint:{'circle-radius':6,'circle-color':'#f2bb69','circle-stroke-width':2,'circle-stroke-color':'#fff'}});if(!target.getLayer('imported-los-points'))target.addLayer({id:'imported-los-points',type:'circle',source:'imported-los',filter:['==',['geometry-type'],'Point'],paint:{'circle-radius':5,'circle-color':['interpolate',['linear'],['get','los_velocity_mm_yr'],-20,'#2a6aa8',0,'#fff',20,'#b52a3c']}});if(!target.getLayer('imported-los-polygons'))target.addLayer({id:'imported-los-polygons',type:'fill',source:'imported-los',filter:['==',['geometry-type'],'Polygon'],paint:{'fill-color':['interpolate',['linear'],['get','los_velocity_mm_yr'],-20,'#2a6aa8',0,'#fff',20,'#b52a3c'],'fill-opacity':.55}});}
function findPlace(text){const known={'abu dhabi':[54.373,24.466],'al ain':[55.751,24.207],liwa:[53.767,23.143],ruwais:[52.733,24.088],'al dhafra':[53.4,23.9]};const key=text.trim().toLowerCase();if(known[key])return known[key];const nums=key.split(/[,\s]+/).map(Number);if(nums.length===2&&nums.every(finite)&&nums[0]>=51&&nums[0]<=57&&nums[1]>=22&&nums[1]<=27)return nums;return null;}
function currentTargetMap(){return['radar','laboratory'].includes(T.route)?T.map:T.route==='climate'?(state.climateMeasure==='air'?regionalAirMap:futureLstMap):T.route==='validation'?futureLstMap:map;}
function bind(){
 document.querySelectorAll('[data-twin-route]').forEach(b=>b.addEventListener('click',()=>openRoute(b.dataset.twinRoute)));
 document.querySelector('.brand').addEventListener('click',e=>{e.preventDefault();openRoute('overview');});
 q('twin-menu').addEventListener('click',()=>{document.body.classList.toggle('twin-collapsed');updateMenu();setTimeout(()=>currentTargetMap()?.resize(),220);});
 q('twin-theme').addEventListener('click',()=>{const light=document.body.classList.toggle('twin-light');q('twin-theme').textContent=light?'Dark theme':'Light theme';try{localStorage.setItem('aduct-theme',light?'light':'dark');}catch{}});
 q('twin-search-form').addEventListener('submit',e=>{e.preventDefault();const p=findPlace(q('twin-search').value);if(!p)return toast('Choose Abu Dhabi, Al Ain, Liwa, Ruwais, or enter longitude, latitude within the UAE.');if(['overview','sources'].includes(T.route))openRoute('satellite');const m=currentTargetMap();m?.flyTo({center:p,zoom:11,duration:650});});
 q('twin-sar-layer').addEventListener('change',renderRadar);q('twin-sar-opacity').addEventListener('input',()=>{if(T.map?.getLayer('analysis'))T.map.setPaintProperty('analysis','raster-opacity',Number(q('twin-sar-opacity').value)/100);});
 q('twin-sar-download').addEventListener('click',exportWorkbenchGrid);q('twin-sar-boundary').addEventListener('click',()=>{if(window.AD_UCT_SAR)saveJSON('Abu_Dhabi_Municipality.geojson',window.AD_UCT_SAR.boundary);});
 for(const id of['twin-lab-mode','twin-lab-model','twin-lab-target','twin-lab-period','twin-lab-field','twin-lab-pathway'])q(id).addEventListener('change',renderLaboratory);
 q('twin-lab-run').addEventListener('click',renderLaboratory);q('twin-air-delta').addEventListener('input',()=>{q('twin-delta-label').textContent=(Number(q('twin-air-delta').value)>=0?'+':'')+Number(q('twin-air-delta').value).toFixed(1)+' °C';clearTimeout(T.renderTimer);T.renderTimer=setTimeout(renderLaboratory,100);});q('twin-swipe').addEventListener('input',scheduleSwipePaint);bindMapSwipe();
 q('twin-lab-export').addEventListener('click',exportComparison);q('twin-lab-grid').addEventListener('click',exportWorkbenchGrid);
 q('twin-workbench-select').addEventListener('click',()=>startTool('box',false));q('twin-workbench-measure').addEventListener('click',()=>startTool('measure',false));q('twin-workbench-clear').addEventListener('click',()=>clearTool(false));q('twin-map-fit').addEventListener('click',()=>{if(T.grid&&T.map)fitContextArea(T.map);});
 q('twin-select-historical').addEventListener('click',()=>startTool('box',true));q('twin-measure-historical').addEventListener('click',()=>startTool('measure',true));q('twin-clear-historical').addEventListener('click',()=>clearTool(true));q('twin-export-area').addEventListener('click',()=>{refreshAreaStatistics();saveJSON('AD_UCT_observed_area_statistics.json',{...T.areaSummary,baseline_comparison:T.baselineComparison?.period===T.areaSummary.period?T.baselineComparison:null});});
 q('twin-sensor-file').addEventListener('change',e=>importSensors(e.target.files[0]));q('twin-sensor-series').addEventListener('change',renderSensorSeries);q('twin-sensor-clear').addEventListener('click',()=>{T.sensors=[];q('twin-sensor-series').innerHTML='<option value="">No observations</option>';q('twin-sensor-file').value='';renderSensorSeries();paintImportedLayers();});
 q('twin-sensor-template').addEventListener('click',()=>download('AD_UCT_sensor_template.csv','sensor_id,timestamp,longitude,latitude,variable,value,unit,qc_flag\n'));
 q('twin-insar-file').addEventListener('change',e=>importInSAR(e.target.files[0]));q('twin-insar-clear').addEventListener('click',()=>{T.insar=null;q('twin-insar-file').value='';importStatus('twin-insar-status','No displacement observations loaded.');paintImportedLayers();});q('twin-insar-schema').addEventListener('click',()=>saveJSON('AD_UCT_InSAR_schema.json',{type:'FeatureCollection',features:[],required_feature_properties:{los_velocity_mm_yr:'number',velocity_uncertainty_mm_yr:'nonnegative number',reference_id:'string',orbit:'ascending or descending',start_date:'ISO date',end_date:'ISO date'},note:'Empty template only. Supply actual processed, quality-controlled LOS products. No vertical-subsidence assumption.'}));
 q('twin-export-registry').addEventListener('click',()=>saveJSON('AD_UCT_scientific_registry.json',{...R,source_catalogue:data.catalog,original_future_method:futureLstIndex().metadata,validation:mlValidationIndex().metadata}));
 document.querySelectorAll('#sat-controls select,#sat-controls input,#target-buttons button,#municipality-focus').forEach(e=>e.addEventListener('change',()=>setTimeout(refreshAreaStatistics,600)));
 document.querySelectorAll('#target-buttons button').forEach(e=>e.addEventListener('click',()=>setTimeout(refreshAreaStatistics,300)));
 document.querySelector('#twin-lst-ndvi-scatter').closest('details').addEventListener('toggle',refreshAreaStatistics);
}
function bootstrap(){if(T.ready)return;T.ready=true;bind();if(map){map.off('click',showMapPopup);map.on('click',e=>{if(T.tool&&T.toolHistorical)toolClick([e.lngLat.lng,e.lngLat.lat],map,true);else showMapPopup(e);});}try{if(localStorage.getItem('aduct-theme')==='light'){document.body.classList.add('twin-light');q('twin-theme').textContent='Dark theme';}}catch{}if(window.innerWidth<=900)document.body.classList.add('twin-collapsed');openRoute('common');window.ADUCT={state:T,openRoute,renderLaboratory,renderRadar,refreshAreaStatistics,exportComparison,exportWorkbenchGrid,importSensors,importInSAR,findPlace,selectedIndices};}
window.addEventListener('aduct:ready',bootstrap,{once:true});
// The app's asynchronous local data load normally emits aduct:ready after this script registers.
if(typeof data!=='undefined'&&data&&typeof map!=='undefined'&&map)setTimeout(bootstrap,0);
})();

