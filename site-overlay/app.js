'use strict';
const $=s=>document.querySelector(s);
const $$=s=>[...document.querySelectorAll(s)];
const state={view:'satellite',target:'day',mapKey:'latest',scenario:'ssp245',period:'2050',variable:'tas',season:'JJA',product:'nex',climateMeasure:'air',futureTarget:'day',futureModel:'rf',futureLayer:'change',layer:'temperature',distance:3,perspective:'2d',opacity:0.90,gapEstimates:true,markEstimates:false,ndviSource:'modis',colorScale:'local',insightBenchmark:'p95',municipality:'all',blendOpacity:.58,buildingOpacity:.92,futureOpacity:.92,validationField:'mean_residual'};
let data=null,map=null,extent=null;
const f=(v,d=1)=>Number.isFinite(v)?v.toFixed(d):'—';
const esc=v=>String(v??'').replace(/[&<>"']/g,c=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[c]));
const metric=(label,value,unit,caption,accent=false)=>`<div class="metric"><div class="metric-label">${esc(label)}</div><div class="metric-value ${accent?'metric-accent':''}">${esc(value)}${unit?`<small>${esc(unit)}</small>`:''}</div><div class="metric-caption">${esc(caption)}</div></div>`;
const seriesColors={day:'#e48a3d',night:'#4779a5',ssp245:'#188b7e',ssp585:'#d77d46'};
function toast(message){$('#toast').textContent=message;$('#toast').hidden=false;clearTimeout(toast.timer);toast.timer=setTimeout(()=>$('#toast').hidden=true,4200);}
function download(name,body,type='text/csv;charset=utf-8'){const a=document.createElement('a');a.href=URL.createObjectURL(new Blob([body],{type}));a.download=name;a.click();setTimeout(()=>URL.revokeObjectURL(a.href),5000);}
function csv(rows){if(!rows.length)return '';const keys=[...new Set(rows.flatMap(Object.keys))];return keys.join(',')+'\n'+rows.map(r=>keys.map(k=>'"'+(r[k]!==null&&typeof r[k]==='object'?JSON.stringify(r[k]):String(r[k]??'')).replace(/"/g,'""')+'"').join(',')).join('\n');}
function mapPeriodLabel(m){return m?.key==='mean_all'?'2002–2024 average':m?.key==='baseline'?'2002–2020 baseline':'Summer '+(m?.key||'2024');}
function currentMap(){return data?.satellite?.maps?.find(m=>m.key===state.mapKey)||data?.satellite?.maps?.[0];}
function mean(values){const a=(values||[]).filter(Number.isFinite);return a.length?a.reduce((a,b)=>a+b,0)/a.length:null;}
function quantile(a,p){a=a.filter(Number.isFinite).sort((x,y)=>x-y);return a.length?a[Math.min(a.length-1,Math.floor((a.length-1)*p))]:null;}
function mapStats(m,target){const v=m?.grid?.[target]||[],g=m?.grid;let total=0,weighted=0;if(g){for(let i=0;i<v.length;i++){if(!Number.isFinite(v[i]))continue;const index=data?.regional_index,j=index?.support_lookup?.[i];const lat=g.bounds[3]-(Math.floor(i/g.width)+.5)*(g.bounds[3]-g.bounds[1])/g.height,w=j!==undefined?index.support_weights[j]:Math.cos(lat*Math.PI/180);total+=w;weighted+=v[i]*w;}}return{mean:m?.stats?.[target]?.mean_c??(total?weighted/total:null),valid:v.filter(Number.isFinite).length,total:v.length,low:quantile(v,.02),high:quantile(v,.98)};}

function studyExtentGeoJSON(){
  if(data?.geography?.study_area)return data.geography.study_area;
  const [west,south,east,north]=data?.satellite?.aoi_bbox||[54.1,24.1,54.9,24.75];
  return{type:'FeatureCollection',features:[{type:'Feature',properties:{name:'Current analysis extent',boundary_type:'Satellite acquisition domain',is_legal_boundary:false},geometry:{type:'Polygon',coordinates:[[[west,south],[east,south],[east,north],[west,north],[west,south]]]}}]};
}
function lineChart(target,series,{unit='°C',xLabels=null,selectedIndex=null,empty='No downloaded observations are available.',yLabel=null}={}){
  const el=$(target);const valid=series.flatMap(s=>[...(s.values||[]),...(s.lower||[]),...(s.upper||[])]).filter(Number.isFinite);
  if(!valid.length){el.innerHTML=`<div class="chart-empty">${esc(empty)}</div>`;return;}
  const width=Math.max(320,Math.round((el.clientWidth||940)-40)),height=250,left=57,right=24,top=17,bottom=39;
  let min=Math.min(...valid),max=Math.max(...valid);const pad=Math.max((max-min)*.18,unit===''?.005:1),rounder=unit===''?100:1;min=Math.floor((min-pad)*rounder)/rounder;max=Math.ceil((max+pad)*rounder)/rounder;
  const rough=(max-min)/4,power=10**Math.floor(Math.log10(rough)),frac=rough/power,step=(frac<=1.5?1:frac<=3?2:frac<=7?5:10)*power;
  min=Math.floor(min/step)*step;max=Math.ceil(max/step)*step;const tickCount=Math.round((max-min)/step),precision=step<1?2:0;
  const n=Math.max(...series.map(s=>s.values.length)),xs=i=>left+(width-left-right)*i/Math.max(1,n-1),ys=v=>height-bottom-(v-min)/(max-min)*(height-top-bottom);
  let html=`<svg viewBox="0 0 ${width} ${height}" preserveAspectRatio="none" role="img" aria-label="${esc(yLabel||'Temperature in degrees Celsius')}">`;
  for(let i=0;i<=tickCount;i++){const value=min+i*step,y=ys(value);html+=`<line class="grid" x1="${left}" y1="${y}" x2="${width-right}" y2="${y}"/><text x="${left-12}" y="${y+4}" text-anchor="end">${f(value,precision)}${i===tickCount?unit:''}</text>`;}
  if(selectedIndex!==null)html+=`<line x1="${xs(selectedIndex)}" y1="${top}" x2="${xs(selectedIndex)}" y2="${height-bottom}" stroke="#bed7d8" stroke-dasharray="4 4"/>`;
  const labels=xLabels||series[0].labels||[];
  labels.forEach((label,i)=>{if(n>8&&i%Math.max(1,Math.ceil(n/6))!==0&&i!==n-1)return;html+=`<text x="${xs(i)}" y="${height-12}" text-anchor="middle">${esc(label)}</text>`;});
  for(const s of series){
    if(s.lower&&s.upper&&s.lower.every(Number.isFinite)&&s.upper.every(Number.isFinite)){
      const points=s.upper.map((v,i)=>`${xs(i)},${ys(v)}`).concat(s.lower.map((v,i)=>`${xs(i)},${ys(v)}`).reverse()).join(' ');
      html+=`<polygon points="${points}" fill="${s.color}" opacity="0.10"/>`;
    }
    let d='';let move=true;s.values.forEach((v,i)=>{if(!Number.isFinite(v)){move=true;return;}d+=`${move?'M':'L'}${xs(i)},${ys(v)} `;move=false;});
    html+=`<path d="${d}" stroke="${s.color}" fill="none" stroke-width="2.7" vector-effect="non-scaling-stroke"/>`;
    s.values.forEach((v,i)=>{if(!Number.isFinite(v))return;html+=`<circle cx="${xs(i)}" cy="${ys(v)}" r="${n>8?2.8:4.5}" fill="${s.color}"><title>${esc(s.name)} · ${esc(labels[i])}: ${f(v,2)} ${unit}</title></circle>`;});
  }
  el.innerHTML=html+'</svg>';
}
function renderHistory(){
  const rows=data.satellite?.annual||[];
  $('#trend-description').textContent=data.satellite?.series_description||'June–August seasonal mean LST over the acquisition domain';
  $('#trend-note').textContent=data.satellite?.series_note||'Cloud and thermal-quality flags are applied before aggregation. Missing observations are not interpolated.';
  lineChart('#historical-chart',[{name:'Daytime',color:seriesColors.day,values:rows.map(r=>r.day_c),labels:rows.map(r=>r.year)},{name:'Nighttime',color:seriesColors.night,values:rows.map(r=>r.night_c)}]);
  const vegetation=(data.vegetation?.annual||[]).filter(r=>r.year>=2002&&r.year<=2024);lineChart('#vegetation-chart',[{name:'NDVI',color:'#328365',values:vegetation.map(r=>r.ndvi),labels:vegetation.map(r=>r.year)}],{unit:'',yLabel:'Normalized difference vegetation index'});
}
function activeClimate(){return data?.climate_products?.find(p=>p.id===state.product)||data?.climate;}
function climateRecords(){return(activeClimate()?.periods||[]).filter(r=>r.variable===state.variable&&(r.season||'annual')===state.season);}
function climateRow(scenario,period){return climateRecords().find(r=>r.scenario===scenario&&String(r.period)===String(period));}
function renderClimate(){
  syncFutureClimateMode();activateMunicipalContext();renderFutureHeatFindings();
  if(state.climateMeasure==='lst'||state.climateMeasure==='validation'){renderFutureLst();return;}
  const climate=activeClimate(),row=climateRow(state.scenario,state.period),variable={tas:'Mean air',tasmax:'Mean daily maximum air',tasmin:'Mean daily minimum air'}[state.variable];
  const anomaly=row?.anomaly_c,modelCount=Array.isArray(row?.models)?row.models.length:0;
  $('#climate-source-pill').textContent=climate?.id==='nex'?'NASA NEX · Emirate mean':'CMIP6 · native grids';
  $('#climate-metrics').innerHTML=metric('Projected warming',Number.isFinite(anomaly)?`${anomaly>=0?'+':''}${f(anomaly)}`:'—','°C',row?.complete===false?'Source coverage incomplete':'Compared with 2001–2020',true)+metric('Time period',state.period,'',row?.period_label||'No downloaded estimate')+metric('Emissions pathway',state.scenario==='ssp245'?'SSP2-4.5':'SSP5-8.5','',state.scenario==='ssp245'?'Intermediate emissions':'Very high emissions')+metric('Climate models',modelCount||'—','',climate?.id==='nex'?'NEX · 0.25° regional grid':'Native grids · regional air temperature');
  $('#climate-chart-description').textContent=`Change in ${variable.toLowerCase()} temperature · ${state.season==='JJA'?'June–August':'all months'}`;
  const periods=['baseline','2030','2050','2090'];
  const series=['ssp245','ssp585'].map(scenario=>({name:scenario==='ssp245'?'SSP2-4.5':'SSP5-8.5',color:seriesColors[scenario],values:periods.map(p=>{const r=climateRow(scenario,p);return p==='baseline'?0:r?.anomaly_c;}),lower:periods.map(p=>climateRow(scenario,p)?.lower_anomaly_c),upper:periods.map(p=>climateRow(scenario,p)?.upper_anomaly_c)}));
  lineChart('#future-chart',series,{xLabels:['2001–2020','2030','2050','2090'],selectedIndex:periods.indexOf(state.period),yLabel:'Projected air temperature change from baseline in degrees Celsius',empty:'No complete climate values are available for this selection.'});
  $('#climate-note').textContent=row?.complete===false?`Selected window is incomplete (${row.months}/${row.expected_months} months); no full-window temperature is reported. ${climate?.uncertainty_note||''}`:climate?.uncertainty_note||'Lines show scenario-conditioned estimates, not urban surface-temperature predictions.';
  const modelRows=Array.isArray(row?.models)?row.models:[];
  if(modelRows.length){
    $('#model-list-description').textContent=climate?.id==='nex'?'Selected NEX models · each model’s baseline':'Native CMIP6 models · each model’s baseline';
    $('#model-comparison').innerHTML=modelRows.map(m=>`<div class="model-row"><div class="model-label"><span>${esc(m.name)}</span><strong>${m.anomaly_c>=0?'+':''}${f(m.anomaly_c)} °C</strong></div><div class="model-bar-track"><div class="model-bar" style="width:${Math.max(0,Math.min(100,m.anomaly_c/10*100))}%"></div></div></div>`).join('');
  }else{
    $('#model-list-description').textContent='Selected climate summary';
    $('#model-comparison').innerHTML=`<div class="mini-facts"><div><span>Source</span><strong>${esc(climate?.short_source||'Acquisition pending')}</strong></div><div><span>Statistic</span><strong>${esc(climate?.statistic_label||'Not available')}</strong></div><div><span>Reference</span><strong>2001–2020</strong></div><div><span>Projected mean</span><strong>${f(row?.mean_c)} °C</strong></div>${Number.isFinite(row?.lower_c)?`<div><span>Lower ensemble value</span><strong>${f(row.lower_c)} °C</strong></div><div><span>Upper ensemble value</span><strong>${f(row.upper_c)} °C</strong></div>`:''}</div><p class="model-small">${esc(climate?.ensemble_note||'Individual model contributions are not available in the downloaded summary. No model count is assumed.')}</p>`;
  }
  $('#model-comparison').insertAdjacentHTML('beforeend',`<p class="model-small">${esc(climate?.context_note||'')}</p><div class="chart-key"><span style="--series-color:#188b7e">SSP2-4.5</span><span style="--series-color:#d77d46">SSP5-8.5</span></div>`);
  $('#method-climate').textContent=climate?.method_note||'The dataset registry records the climate product and reference-period construction.';
  renderRegionalClimateMap(row);renderReanalysis();renderExperience();
}
function renderReanalysis(){
  const rows=(data.historical_climate?.series||[]).filter(r=>r.season===state.season),key={tas:'temperature_2m_mean',tasmax:'temperature_2m_max',tasmin:'temperature_2m_min'}[state.variable];
  $('#reanalysis-description').textContent=`${state.season==='JJA'?'Summer':'Annual'} · land-area mean across Abu Dhabi Emirate`;
  $('#reanalysis-note').textContent=data.historical_climate?.note||'A representative reanalysis grid cell; not a city-wide thermal satellite average.';
  lineChart('#reanalysis-chart',[{name:'ERA5-Land',color:'#537f99',values:rows.map(r=>r[key]),labels:rows.map(r=>r.year)}],{empty:'No historical reanalysis values are available for this selection.'});
}
function renderSources(){
  $('#source-table tbody').innerHTML=(data.catalog||[]).map(r=>`<tr><td><a href="${esc(r.source_url)}" target="_blank" rel="noreferrer">${esc(r.name)}</a></td><td>${esc(r.role)}</td><td>${esc(r.support)}</td><td><span class="badge ${r.status==='downloaded'?'':'pending'}">${esc(r.status_label||r.status)}</span></td></tr>`).join('');
  $('#method-boundary').textContent=data.geography?.boundary_note||'The official municipality and statistical urban footprints represent different spatial definitions.';
}
function switchView(view){
  if(!['satellite','climate'].includes(view))view='satellite';
  state.view=view;
  $$('.nav-item').forEach(b=>{const active=b.dataset.view===view;b.classList.toggle('active',active);b.setAttribute('aria-current',active?'page':'false');});
  $$('.view').forEach(el=>{el.hidden=el.id!==view+'-view';el.setAttribute('aria-hidden',String(el.hidden));});
  $('#sat-controls').hidden=view!=='satellite';$('#climate-controls').hidden=view!=='climate';
  $('#page-title').textContent=view==='satellite'?'Heat & Vegetation':'Future Climate';
  $('#page-subtitle').textContent=view==='satellite'?'Explore surface temperature, heat clusters and vegetation across Abu Dhabi.':'Compare regional air-temperature warming under two emissions pathways.';
  if(view==='satellite')setTimeout(()=>map?.resize(),80);else renderClimate();
  renderExperience();activateMunicipalContext();window.scrollTo?.({top:0,behavior:'smooth'});
}
async function init(){
  try{if(window.ABU_DHABI_DATA)data=window.ABU_DHABI_DATA;else{const res=await fetch('data/dashboard.json');if(!res.ok)throw Error('Research data file unavailable');data=await res.json();}
    const index=data.regional_index;if(index)index.support_lookup=Object.fromEntries(index.support_indices.map((v,i)=>[v,i]));
    const maps=data.satellite?.maps||[];if(maps.length){state.mapKey=maps[0].key;$('#map-year').innerHTML=maps.map(m=>`<option value="${esc(m.key)}">${esc(m.label)}</option>`).join('');}
    if(!data.regional_index&&window.ABU_DHABI_COVERAGE_REPAIR?.sentinel_ndvi){$('#ndvi-source').options[1].disabled=false;state.ndviSource='sentinel';$('#ndvi-source').value='sentinel';}
    $('#updated-label').textContent=`Acquired ${data.acquisition_date||'27 Nov 2026'}`;$('#data-status').textContent='Satellite maps and climate projections ready';
    $('#climate-product').value=state.product;configureClimateVariables();setContextOpacity(state.opacity*100);
    if(window.ensureRegionalPeriod)await window.ensureRegionalPeriod(state.mapKey);
    configureFutureLst();configureMapSymbology();configureThermalInsights();configureMunicipalityContext();setupMap();renderThermal();renderHistory();renderClimate();renderSources();renderMapMethods();switchView('satellite');window.dispatchEvent(new CustomEvent('aduct:ready'));
  }catch(error){$('#data-status').textContent='Research data could not be loaded. Reopen the supplied dashboard folder.';$('.status-line').hidden=false;$('#updated-label').hidden=true;console.error(error);}
}
$$('.nav-item').forEach(b=>b.addEventListener('click',()=>switchView(b.dataset.view)));
$$('#target-buttons button').forEach(b=>b.addEventListener('click',()=>{state.target=b.dataset.target;$$('#target-buttons button').forEach(c=>{c.classList.toggle('selected',c===b);c.setAttribute('aria-pressed',String(c===b));});if(data)renderThermal();}));
$('#map-year').addEventListener('change',e=>{state.mapKey=e.target.value;if(state.mapKey!=='2024'&&state.ndviSource==='sentinel'){state.ndviSource='modis';$('#ndvi-source').value='modis';}if(data)renderThermal();});
$('#map-layer').addEventListener('change',e=>{state.layer=e.target.value;if(state.layer==='ndvi'&&state.mapKey!=='2024'){state.ndviSource='modis';$('#ndvi-source').value='modis';}if(data)renderThermal();});
$('#show-heat-persistence').addEventListener('click',()=>{state.layer='persistence';syncHistoricalLayerControls();if(data)renderThermal();});
$('#mark-estimates').addEventListener('change',e=>{state.markEstimates=e.target.checked;if(data)renderThermal();});
$('#show-gap-estimates').addEventListener('change',e=>{state.gapEstimates=e.target.checked;if(data)renderThermal();});
$('#ndvi-source').addEventListener('change',e=>{state.ndviSource=e.target.value;if(state.ndviSource==='sentinel'){state.mapKey='2024';$('#map-year').value='2024';}if(data)renderThermal();});
$('#hotspot-distance').addEventListener('change',e=>{state.distance=Number(e.target.value);if(data)renderThermal();});
$('#basemap').addEventListener('change',setBasemap);
$('#show-boundary').addEventListener('change',updateBoundaryVisibility);
$('#show-study-boundary').addEventListener('change',updateBoundaryVisibility);
$('#show-buildings').addEventListener('change',updateBuildingVisibility);
$$('#perspective-buttons button').forEach(button=>button.addEventListener('click',()=>setContextPerspective(button.dataset.perspective)));
function setOverlayOpacity(value){setContextOpacity(value);}
$('#layer-opacity').addEventListener('input',e=>setOverlayOpacity(Number(e.target.value)));
$('#restore-overlay').addEventListener('click',()=>setOverlayOpacity(60));
$('#fit-emirate').addEventListener('click',fitFullEmirate);
$('#show-emirate-boundary').addEventListener('change',updateBoundaryVisibility);
$('#reset-map').addEventListener('click',()=>{if(map&&extent){setContextPerspective('2d');map.fitBounds(extent,{padding:50,pitch:0,bearing:0,duration:700});}});
for(const [id,key]of[['climate-scenario','scenario'],['climate-period','period'],['climate-variable','variable'],['climate-season','season']])$('#'+id).addEventListener('change',e=>{state[key]=e.target.value;if(data)renderClimate();});
$('#climate-product').addEventListener('change',e=>{state.product=e.target.value;configureClimateVariables();if(data)renderClimate();});
$('#download-current').addEventListener('click',()=>{if(!data)return toast('The research data have not loaded yet.');if(isFutureHotAreas())exportFutureHotAreas();else if(isFutureInsight())exportThermalInsight(true);else if(state.view==='satellite'&&state.layer==='persistence')exportThermalInsight();else if(state.view==='climate'&&state.climateMeasure==='validation')exportMLValidation();else if(state.view==='climate'&&state.climateMeasure==='lst')exportFutureLst();else if(state.view==='climate')download(`abu_dhabi_${state.product}_${state.season}_climate.csv`,csv(climateRecords().filter(r=>r.scenario===state.scenario)));else if(state.view==='sources')download('abu_dhabi_data_catalogue.json',JSON.stringify(data.catalog,null,2),'application/json');else if(state.layer==='hotspots')exportHotspotGrid();else if(state.layer==='ndvi'&&state.ndviSource==='sentinel'&&state.mapKey==='2024')exportSentinelGrid();else exportCurrentSurfaceGrid();});
$('#download-manifest').addEventListener('click',()=>{if(data)download('abu_dhabi_data_provenance.json',JSON.stringify({acquisition_date:data.acquisition_date,catalog:data.catalog,satellite:data.satellite?.metadata,climate:data.climate?.metadata,climate_products:(data.climate_products||[]).map(p=>({id:p.id,metadata:p.metadata})),geography:data.geography?.metadata,model_validation:mlValidationIndex().metadata,municipality_context:municipalityData().metadata,expanded_building_context:fullBuildingContext().metadata,hotspots:window.ABU_DHABI_HOTSPOTS?.metadata,map_assets:window.ABU_DHABI_MAP_ASSETS?.metadata,temporal_averages:window.ABU_DHABI_AVERAGES?.metadata,average_hotspot_methods:{observed:window.ABU_DHABI_AVERAGES?.hotspots?.observed?.metadata,model_assisted:window.ABU_DHABI_AVERAGES?.hotspots?.model_assisted?.metadata},coastline_display:window.ABU_DHABI_LAND_ALPHA?.mask_label,coverage_repair:window.ABU_DHABI_COVERAGE_REPAIR?.metadata,reconstruction:window.ABU_DHABI_COVERAGE_REPAIR?.reconstructions?.metadata,sentinel_ndvi:window.ABU_DHABI_COVERAGE_REPAIR?.sentinel_ndvi?.methods},null,2),'application/json');});

function configureClimateVariables(){
  const names={tas:'Mean air temperature',tasmax:'Mean daily maximum air temperature',tasmin:'Mean daily minimum air temperature'};
  const available=Object.keys(names).filter(v=>(activeClimate()?.periods||[]).some(r=>r.variable===v&&r.complete!==false&&Number.isFinite(r.mean_c)));
  if(!available.includes(state.variable))state.variable=available[0]||'tas';
  $('#climate-variable').innerHTML=available.map(v=>`<option value="${v}">${names[v]}</option>`).join('');
  $('#climate-variable').value=state.variable;
  $('#climate-variable-control').hidden=available.length<2;
  $('#climate-variable-reading').hidden=available.length!==1;
  $('#climate-variable-reading').textContent='Measure: '+(names[available[0]]||'No downloaded measure');
}
function syncMapControls(){
  if(!data)return;
  syncHistoricalLayerControls();
  const sentinel=state.layer==='ndvi'&&state.ndviSource==='sentinel';
  const maps=(data.satellite?.maps||[]).filter(m=>!sentinel||m.key==='2024');
  if(!maps.some(m=>m.key===state.mapKey))state.mapKey=maps[0]?.key||'2024';
  $('#map-year').innerHTML=maps.map(m=>`<option value="${esc(m.key)}">${esc(mapPeriodLabel(m))}</option>`).join('');
  $('#map-year').value=state.mapKey;$('#ndvi-source').value=state.ndviSource;
  $('#target-buttons').hidden=state.layer==='ndvi';$('#thermal-target-label').hidden=state.layer==='ndvi';
  $('#thermal-time-control').hidden=state.layer==='ndvi';
  $('#hotspot-controls').hidden=state.layer!=='hotspots';$('#ndvi-source-controls').hidden=state.layer!=='ndvi';syncThermalInsightControls();
}
function renderExperience(){
  if(!data)return;
  const climate=state.view==='climate',m=currentMap(),period=mapPeriodLabel(m);
  let summary='',hint='';
  if(state.view==='satellite'&&state.layer==='persistence')return;
  if(climate&&(state.climateMeasure==='lst'||state.climateMeasure==='validation')){renderFutureSelection();return;}
  if(climate){
    const row=climateRow(state.scenario,state.period),pathway=state.scenario==='ssp245'?'Intermediate emissions':'Very high emissions';
    summary=`${state.period} · ${pathway} (${state.scenario==='ssp245'?'SSP2-4.5':'SSP5-8.5'}) · ${state.season==='JJA'?'Summer':'All months'}`;
    hint=`${row?.period_label||''}. Warming is compared with 2001–2020. ${state.product==='nex'?'NASA NEX':'Native CMIP6'} uses three selected models at regional scale.`;
  }else if(state.layer==='ndvi'){
    const sentinel=state.ndviSource==='sentinel';summary=`Vegetation (NDVI) · ${period} · ${sentinel?'Sentinel-2':'MODIS'}`;
    hint=sentinel?'Sentinel-2 summer 2024 observations.':'MODIS annual observations combined into period means where selected. Estimates remain identified in cell details and downloads.';
  }else if(state.layer==='hotspots'){
    summary=`${state.target==='day'?'Daytime':'Nighttime'} heat clusters · ${period} · ${state.distance} km neighbourhood`;
    hint=getHotspotMap()?.input_contains_model_estimates?'Exploratory Gi* from the multi-year temperature field, including validated estimates. Red: warmer clusters; blue: cooler clusters.':'Observed-temperature Gi*: red shows warmer clusters and blue shows cooler clusters.';
  }else{
    const estimates=displayGrid()?.estimated_flags?.filter(Boolean).length||0;
    summary=`${state.target==='day'?'Daytime':'Nighttime'} surface temperature · ${period}`;
    hint=`${m?.key==='mean_all'?'Mean of accepted 2002–2024 summer observations':'Satellite surface temperature'}${estimates?' with identified model estimates':''}. Click a cell for source and observed-year count.`;
  }
  $('#selection-summary').textContent=summary;$('#selection-hint').textContent=hint+' Across Abu Dhabi Emirate; marine water is excluded.';
  $('#download-label').textContent=climate?'Download projections':'Download map data';
  $('#download-current').setAttribute('aria-label',climate?'Download climate projections for the selected pathway and season':'Download the selected map grid with coordinates and data-source flags');
  $('#download-current').setAttribute('title',climate?'CSV · selected pathway and season across all time windows':'CSV · selected map, coordinates, observations and marked estimates');
}
$('#guide-toggle').addEventListener('click',()=>{const guide=$('#quick-guide');guide.hidden=!guide.hidden;$('#guide-toggle').setAttribute('aria-expanded',String(!guide.hidden));$('#guide-toggle').textContent=guide.hidden?'Show guide':'Hide guide';});
let chartResizeTimer=null;
window.addEventListener?.('resize',()=>{clearTimeout(chartResizeTimer);chartResizeTimer=setTimeout(()=>{if(!data)return;renderHistory();if(state.view==='climate')renderClimate();},150);});

init();
