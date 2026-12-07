(() => {
  'use strict';
  const datasets = {
    emirate:{key:'ABU_DHABI_EMIRATE_GRID',file:'emirate-overview.js'},
    municipality:{key:'ABU_DHABI_COMMON_GRID',file:'city-100m.js'}
  };
  const requests = new Map();
  let mode = 'emirate', transition = 0;
  const dataset = next => next === 'emirate' ? 'emirate' : 'municipality';
  const grid = () => window[datasets[dataset(mode)].key];
  const bounds = () => {
    const [west,south,east,north] = grid().bounds;
    return [[west,south],[east,north]];
  };
  const byId = id => document.getElementById(id);
  const colors = {
    heat:['#fff4b3','#f9a34d','#dd5439','#8c1739'],
    green:['#f4ebbf','#b3d589','#4e9a65','#065643'],
    los:['#a31930','#f18365','#fff7ed','#62b9e4','#095492']
  };
  const classes = {
    '-3':['#2166ac','Cold · q ≤ 0.01'], '-2':['#67a9cf','Cold · 0.01 < q ≤ 0.05'],
    '-1':['#d1e5f0','Cold · 0.05 < q ≤ 0.10'], '0':['#e4e9e6','Not significant'],
    '1':['#fddbc7','Hot · 0.05 < q ≤ 0.10'], '2':['#ef8a62','Hot · 0.01 < q ≤ 0.05'],
    '3':['#b2182b','Hot · q ≤ 0.01']
  };
  const sourceLabels = {
    1:'Higher-resolution optical composite',
    2:'Archived MODIS observation',
    3:'Validated MODIS-grid model estimate'
  };
  let target, cells, displayIndex, canvas, popup, ready = false, highlighted = null;
  let activeLayer;
  const layerData = new WeakMap();

  function decode(text, Type) {
    const bytes = fflate.gunzipSync(Uint8Array.from(atob(text), char=>char.charCodeAt(0)));
    return new Type(bytes.buffer,bytes.byteOffset,bytes.byteLength/Type.BYTES_PER_ELEMENT);
  }

  function unpack(layer) {
    if (!layerData.has(layer)) {
      layerData.set(layer,{
        values:decode(layer.values,Int16Array),
        support:layer.support ? decode(layer.support,Uint8Array) : null,
        source:layer.sourceFlags ? decode(layer.sourceFlags,Uint8Array) : null
      });
    }
    return layerData.get(layer);
  }

  function rgb(hex) {
    return [1,3,5].map(offset=>parseInt(hex.slice(offset,offset+2),16));
  }

  function palette(layer) {
    const stops = colors[layer.palette]?.map(rgb);
    return stops && Array.from({length:256},(_,i)=>{
      const position = i/255*(stops.length-1), left=Math.floor(position);
      const right=Math.min(left+1,stops.length-1);
      return stops[left].map((start,channel)=>Math.round(start+(stops[right][channel]-start)*(position-left)));
    });
  }

  function paintLayer(layer) {
    const packet = grid(), display = packet.display;
    const ctx = canvas.getContext('2d'), pixels = ctx.createImageData(display.width,display.height);
    const values = unpack(layer).values;
    const swatches = palette(layer);
    const cluster = Object.fromEntries(Object.entries(classes).map(([id,[hex]])=>[id,rgb(hex)]));
    const [min,max] = layer.range || [0,1];
    for (let i=0;i<displayIndex.length;i++) {
      const index = displayIndex[i]-1;
      if (index < 0) continue;
      const value = values[index];
      const color = value===packet.missing ? [180,192,195] :
        swatches ? swatches[Math.min(255,Math.max(0,Math.round((value*packet.valueScale-min)/(max-min)*255)))] :
        cluster[Math.round(value*packet.valueScale)];
      if (color) {
        const offset = i*4;
        pixels.data[offset]=color[0];
        pixels.data[offset+1]=color[1];
        pixels.data[offset+2]=color[2];
        pixels.data[offset+3]=255;
      }
    }
    ctx.putImageData(pixels,0,0);
    const texture={url:canvas.toDataURL('image/png'),coordinates:imageCoordinates(display.bounds)};
    const source = target.getSource('common-cells');
    if (source) source.updateImage(texture);
    else {
      target.addSource('common-cells',{type:'image',...texture});
      target.addLayer({id:'common-values',type:'raster',source:'common-cells',paint:{
        'raster-opacity':Number(byId('common-grid-opacity').value)/100,
        'raster-resampling':'nearest','raster-fade-duration':0
      }},'common-building-extrusions');
    }
  }

  function clickedCell({lng,lat}) {
    const {width,height,bounds:[west,south,east,north]} = grid().display;
    const mercatorY = degree=>Math.log(Math.tan(Math.PI/4+degree*Math.PI/360));
    const x = Math.floor((lng-west)/(east-west)*width);
    const y = Math.floor((mercatorY(north)-mercatorY(lat))/(mercatorY(north)-mercatorY(south))*height);
    if (x<0||x>=width||y<0||y>=height) return -1;
    return displayIndex[y*width+x]-1;
  }

  function describe(i) {
    const packet = grid(), readout = byId('common-grid-readout');
    const cell = cells[i], row=Math.floor(cell/packet.width), col=cell%packet.width;
    const text = layer => {
      const {values,support,source} = unpack(layer);
      if (values[i] === packet.missing) return 'No usable data';
      const value = values[i]*packet.valueScale;
      if (layer.palette === 'cluster') return classes[Math.round(value)]?.[1] || String(value);
      const count = support?.[i] ? ' · '+support[i]+' '+layer.supportLabel.toLowerCase() : '';
      const attribution = source?.[i] ? ' · '+sourceLabels[source[i]] : '';
      return new Intl.NumberFormat('en',{maximumFractionDigits:2}).format(value)+' '+layer.unit+count+attribution;
    };
    readout.replaceChildren();
    const heading = document.createElement('strong');
    heading.textContent = mode === 'emirate'
      ? 'Selected Emirate grid cell'
      : 'UTM 40N cell centre · '+(packet.west+100*col+50)+' E · '+(packet.north-100*row-50)+' N';
    readout.append(heading);
    const dl=document.createElement('dl');
    const visible = packet.layers.filter(layer => ['day','night','ndvi','gi'].includes(layer.id));
    if (!visible.includes(activeLayer)) visible.unshift(activeLayer);
    for (const key of ['air_ssp245_2050','surface_ssp245_2050_day']) {
      const comparator = packet.layers.find(layer=>layer.id===key);
      if (comparator && !visible.includes(comparator)) visible.push(comparator);
    }
    for (const layer of visible) {
      const dt=document.createElement('dt'), dd=document.createElement('dd');
      dt.textContent=layer.title;
      dd.textContent=text(layer);
      dl.append(dt,dd);
    }
    readout.append(dl);
    return activeLayer.title+' · '+text(activeLayer);
  }

  function draw() {
    if (!ready) return;
    activeLayer = grid().layers.find(layer=>layer.id===byId('common-grid-layer').value) || grid().layers[0];
    paintLayer(activeLayer);
    const count = activeLayer.count;
    byId('common-grid-title').textContent = activeLayer.title;
    byId('common-grid-source').textContent = activeLayer.period+' · Source scale: '+activeLayer.native;
    const evidence = byId('common-grid-evidence');
    const id = activeLayer.id;
    if (id.startsWith('air_')) {
      evidence.textContent = 'Air-temperature projection';
      evidence.dataset.type = 'projection';
    } else if (id.startsWith('surface_')) {
      evidence.textContent = 'Surface-temperature projection';
      evidence.dataset.type = 'projection';
    } else if (id === 'gi') {
      evidence.textContent = 'Statistical clusters';
      evidence.dataset.type = 'derived';
    } else {
      evidence.textContent = ['day','night'].includes(id) ? 'Observations and estimates' : 'Satellite observations';
      evidence.dataset.type = 'observations';
    }
    evidence.hidden = false;
    byId('common-grid-method').textContent = activeLayer.method+' Gray cells have no usable values for this layer.';
    byId('common-grid-coverage').textContent = count.toLocaleString()+' of '+grid().cellCount.toLocaleString()+' land grid cells with data ('+(100*count/grid().cellCount).toFixed(1)+'% of cells)';
    const legend=byId('common-grid-legend');
    if (activeLayer.palette==='cluster') {
      legend.innerHTML=[-3,-2,-1,0,1,2,3].map(key=>classes[key])
        .map(([color,label])=>'<span><i style="background:'+color+'"></i>'+label+'</span>').join('');
    } else {
      const [min,max]=activeLayer.range;
      legend.innerHTML='<div class="common-gradient" style="background:linear-gradient(90deg,'+colors[activeLayer.palette].join(',')+')"></div>'+
        '<div class="common-ticks"><span>≤ '+min+'</span><span>'+((min+max)/2).toFixed(2)+' '+activeLayer.unit+'</span><span>≥ '+max+'</span></div>';
    }
    popup?.remove();
    if (highlighted!==null) describe(highlighted);
  }

  function loadPacket(next) {
    const id=dataset(next), {key,file}=datasets[id];
    if (window[key]) return Promise.resolve();
    if (!requests.has(id)) {
      const request = new Promise((resolve,reject)=>{
        const script=document.createElement('script');
        script.src='data/common-grid/'+file;
        script.onload=()=>{
          script.remove();
          if (window[key]) resolve();
          else reject(new Error('The selected map data did not register.'));
        };
        script.onerror=()=>{
          script.remove();
          reject(new Error('The selected map data could not load.'));
        };
        document.head.append(script);
      }).finally(()=>requests.delete(id));
      requests.set(id,request);
    }
    return requests.get(id);
  }

  function prepareMapData() {
    const packet=grid(), select=byId('common-grid-layer'), previous=select.value;
    select.replaceChildren();
    for (const [label,layers] of [
      ['Historical heat and vegetation',packet.layers.filter(layer=>['day','night','ndvi','gi'].includes(layer.id))],
      ['Higher-resolution satellite maps',packet.layers.filter(layer=>layer.id.endsWith('_detail'))],
      ['Projected regional air warming',packet.layers.filter(layer=>layer.id.startsWith('air_'))],
      ['Projected surface warming',packet.layers.filter(layer=>layer.id.startsWith('surface_'))]
    ]) {
      if (!layers.length) continue;
      const group=document.createElement('optgroup');
      group.label=label;
      for (const layer of layers) group.append(new Option(layer.title,layer.id));
      select.append(group);
    }
    const corresponding=previous==='day_detail'?'day':previous==='ndvi_detail'?'ndvi':previous;
    if (packet.layers.some(layer=>layer.id===previous)) select.value=previous;
    else if (packet.layers.some(layer=>layer.id===corresponding)) select.value=corresponding;
    cells=decode(packet.cells,Uint32Array);
    displayIndex=decode(packet.display.index,Uint32Array);
    canvas ||= document.createElement('canvas');
    canvas.width=packet.display.width;
    canvas.height=packet.display.height;
    popup?.remove();
    highlighted=null;
    byId('common-grid-readout').textContent='Select a map cell to compare values and see its source.';
  }

  function updateModeControls() {
    const scope = {
      emirate:'Whole Abu Dhabi Emirate · ~1 km display grid',
      municipality:'Abu Dhabi Municipality · 100 m comparison grid',
      city:'Abu Dhabi city · 3D buildings and 100 m comparison grid'
    }[mode];
    byId('common-grid-scope').textContent = scope;
    byId('common-grid-map').setAttribute('aria-label',scope+' interactive map');
    if (window.ADUCT?.state.route === 'common') byId('twin-current-status').textContent = scope;
    for (const button of document.querySelectorAll('[data-common-mode]')) {
      const selected=button.dataset.commonMode===mode;
      button.setAttribute('aria-pressed',String(selected));
      button.classList.toggle('selected',selected);
    }
    byId('common-grid-downloads').hidden=mode==='emirate';
  }

  async function setMode(next) {
    if (!ready) return;
    const intent=++transition;
    if (!window[datasets[dataset(next)].key]) {
      byId('common-grid-coverage').textContent='Loading map data…';
    }
    try {
      await loadPacket(next);
    } catch (error) {
      if (intent===transition) byId('common-grid-coverage').textContent=error.message;
      return;
    }
    if (intent!==transition || state.view!=='common') return;
    const changed=dataset(mode)!==dataset(next);
    mode=next;
    if (changed) {
      prepareMapData();
      target.getSource('common-boundary').setData(grid().boundary);
    }
    updateModeControls();
    setContextPerspective(mode==='city'?'3d':'2d');
    draw();
  }

  async function open() {
    try {
      await loadPacket(mode);
    } catch (error) {
      byId('common-grid-coverage').textContent=error.message;
      return;
    }
    if (state.view !== 'common') return;
    if (target) {
      target.resize();
      if (state.perspective!==(mode==='city'?'3d':'2d')) setContextPerspective(mode==='city'?'3d':'2d');
      else activateMunicipalContext();
      return;
    }
    const packet=grid();
    if (!window.maplibregl) {
      byId('common-grid-coverage').textContent='The map renderer could not load.';
      return;
    }
    prepareMapData();
    byId('common-grid-layer').addEventListener('change',draw);
    byId('common-grid-opacity').addEventListener('input',event=>{
      if (ready && target.getLayer('common-values')) target.setPaintProperty('common-values','raster-opacity',Number(event.target.value)/100);
    });
    for (const button of document.querySelectorAll('[data-common-mode]')) {
      button.addEventListener('click',()=>setMode(button.dataset.commonMode));
    }
    const base=basemapDefinition();
    const fallbackSources = {};
    const fallbackLayers = (mapAssets().fallback_images || []).map((item,index) => {
      const id = 'common-basemap-fallback-'+index;
      fallbackSources[id] = {type:'image',url:item.data_url,coordinates:imageCoordinates(item.bounds)};
      return {id,type:'raster',source:id};
    });
    try {
      target=new maplibregl.Map({container:'common-grid-map',bounds:bounds(),fitBoundsOptions:{padding:42},
        maxZoom:21,maxPitch:65,renderWorldCopies:false,
        style:{version:8,sources:{
          ...fallbackSources,imagery:{type:'raster',tiles:base.tiles,tileSize:256,maxzoom:base.maxzoom,attribution:base.attribution},
          'common-boundary':{type:'geojson',data:packet.boundary}
        },layers:[
          {id:'common-background',type:'background',paint:{'background-color':'#233e49'}},
          ...fallbackLayers,
          {id:'common-imagery',type:'raster',source:'imagery'},
          {id:'common-city-line',type:'line',source:'common-boundary',paint:{'line-color':'#b2e8d9','line-width':1.15,'line-opacity':.86}}
        ]}});
    } catch (error) {
      byId('common-grid-coverage').textContent='WebGL map could not start. The GeoTIFF remains available.';
      return;
    }
    target.addControl(new maplibregl.NavigationControl(),'top-left');
    target.addControl(new maplibregl.FullscreenControl({container:byId('common-grid-panel')}),'top-right');
    target.addControl(new maplibregl.ScaleControl({unit:'metric'}),'bottom-left');
    target.on('load',()=>{
      ready=true;
      registerMunicipalityMap(target,'common',{overview:bounds,before:'common-city-line'});
      updateModeControls();
      if (state.view==='common') setContextPerspective('2d');
      draw();
    });
    target.on('click',event=>{
      if (!ready) return;
      const cell = clickedCell(event.lngLat);
      if (cell<0) return;
      highlighted=cell;
      const content=document.createElement('p');
      content.textContent=describe(highlighted);
      popup?.remove();
      popup=new maplibregl.Popup({maxWidth:'280px'}).setLngLat(event.lngLat).setDOMContent(content).addTo(target);
    });
    target.on('mousemove',event=>{target.getCanvas().style.cursor=clickedCell(event.lngLat)>=0?'pointer':'';});
  }

  window.AbuDhabiCommonGrid={open};
})();

