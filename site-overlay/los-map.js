(() => {
  let bounds;
  const fullView = {padding: 26, duration: 250};
  const get = id => document.getElementById(id);
  let map;
  let popup;
  let packet;
  let packets;
  let areas;
  const areaMarkers = [];
  const evidenceLabel = {priority:'Priority for verification', limited:'Limited evidence', unsupported:'Unconfirmed signal'};
  let sourceReady = false;
  const isCandidate = row => row[5] <= 8 && Math.abs(row[6]) <= 5 && row[2] <= -5 && row[2] + row[6] <= -5;
  const mode = () => get('los-map-layer').value;
  const pointRadius = ['interpolate', ['linear'], ['zoom'], 7, 1.1, 11, 1.8, 12, 2.75, 14, 4.35, 16, 6.1];

  function makeFeatures(items) {
    return {
      type: 'FeatureCollection',
      features: items.flatMap(item => item.rows.map(([lon, lat, rate, pairs, coherence, rms, shift, triangles], index) => {
        const interval = item.temporal_omission_range_mm_yr?.[index];
        return {
          type: 'Feature',
          geometry: {type: 'Point', coordinates: [lon, lat]},
          properties: {rate, pairs, coherence, rms, shift, triangles, track: item.track,
            tile: item.tile, start: item.start, end: item.end,
            ...(interval ? {omitMin: interval[0], omitMax: interval[1]} : {})}
        };
      }))
    };
  }

  function setScreeningFilter() {
    if (!sourceReady) return;
    const candidateOnly = get('los-map-screen').checked;
    const candidates = [
      'all',
      ['<=', ['get', 'rms'], 8],
      ['<=', ['abs', ['get', 'shift']], 5],
      ['<=', ['get', 'rate'], -5],
      ['<=', ['+', ['get', 'rate'], ['get', 'shift']], -5]
    ];
    map.setFilter('los-points', candidateOnly ? candidates : null);
  }

  function updateLayer() {
    if (!sourceReady) return;
    const phaseMode = mode() === 'phase';
    const areaMode = mode() === 'followup';
    const areaVisibility = areaMode ? 'visible' : 'none';
    popup?.remove();
    map.setLayoutProperty('los-points', 'visibility', mode() === 'motion' ? 'visible' : 'none');
    map.setLayoutProperty('los-phase-fill', 'visibility', phaseMode ? 'visible' : 'none');
    for (const layer of ['los-areas-fill', 'los-areas-casing', 'los-areas-outline']) {
      map.setLayoutProperty(layer, 'visibility', areaVisibility);
    }
    for (const marker of areaMarkers) {
      if (areaMode) marker.addTo(map);
      else marker.remove();
    }
    for (const label of get('los-area-list').children) label.disabled = !areaMode;
    get('los-area-tools').hidden = !areaMode;
    get('los-map-options').hidden = mode() !== 'motion';
    get('los-motion-legend').hidden = mode() !== 'motion';
    get('los-area-legend').hidden = !areaMode;
    get('los-phase-legend').hidden = !phaseMode;
    setScreeningFilter();
    updateStatus();
  }

  function showCoverage(event) {
    if (!sourceReady || map.queryRenderedFeatures(event.point, {layers: ['los-points', 'los-areas-fill']}).length) return;
    if (mode() === 'motion') {
      const {x, y} = event.point;
      const nearby = map.queryRenderedFeatures([[x-5, y-5], [x+5, y+5]], {layers: ['los-points']});
      let nearest, bestDistance = 25;
      for (const feature of nearby) {
        const pixel = map.project(feature.geometry.coordinates);
        const distance = (pixel.x-x)**2 + (pixel.y-y)**2;
        if (distance <= bestDistance) {
          nearest = feature;
          bestDistance = distance;
        }
      }
      if (nearest) {
        showPoint({features: [nearest]});
        return;
      }
    }
    if (!map.queryRenderedFeatures(event.point, {layers: ['los-emirate-fill']}).length) return;
    const phaseMode = mode() === 'phase';
    const phase = phaseMode ? map.queryRenderedFeatures(event.point, {layers: ['los-phase-fill']})[0] : null;
    const phaseLabels = {
      passed: 'Passed phase checks on multiple date groups',
      single_pass: 'Passed once. Repeat support is limited.',
      closure_failed: 'Radar measurements did not agree',
      low_quality: 'Signal too weak or disconnected from the reference',
      unsupported: 'No usable three-date radar comparison'
    };
    let heading;
    if (phaseMode) {
      heading = phaseLabels[phase?.properties.category] ?? 'Mapped water or shoreline outside the land mask';
    } else {
      heading = mode() === 'followup' ? 'Outside the outlined follow-up areas' :
        get('los-map-screen').checked ? 'No follow-up point shown here' : 'No motion estimate shown here';
    }
    const text = document.createElement('strong');
    text.textContent = heading;
    popup?.remove();
    popup = new maplibregl.Popup().setLngLat(event.lngLat).setDOMContent(text).addTo(map);
  }

  function showArea(properties, zoom) {
    const center = [Number(properties.lon), Number(properties.lat)];
    const content = document.createElement('div');
    const heading = document.createElement('strong');
    heading.textContent = properties.label;
    const evidence = document.createElement('div');
    evidence.textContent = evidenceLabel[properties.flag];
    const rate = document.createElement('div');
    rate.textContent = Math.abs(properties.median_mm_yr).toFixed(1) +
      ' mm/year away from the satellite (initial screening)';
    const support = document.createElement('div');
    support.textContent = properties.both_reference_away_pixels + ' of ' + properties.network_pixels +
      ' connected-record pixels showed the same direction with both references.';
    const tracks = document.createElement('div');
    tracks.textContent = properties.both_short_tracks_show_away_contrast
      ? 'Both short-period tracks showed the same direction relative to nearby ground.'
      : 'Insufficient overlapping coverage for a two-track check.';
    content.append(heading, evidence, rate, support, tracks);
    const strict = properties.threshold_sensitivity?.find(
      check => check.minimum_coherence === 0.5 && check.maximum_closure_radians < 2);
    if (strict) {
      const check = document.createElement('div');
      check.textContent = strict.fitted_pixels
        ? 'Under stricter checks: ' + strict.same_direction_pixels + ' of ' + strict.fitted_pixels +
          ' fitted pixels showed the same direction with both references.'
        : 'No pixel supported a connected-record fit under the stricter checks.';
      content.appendChild(check);
    }
    popup?.remove();
    if (zoom) map.easeTo({center, zoom: 14.4, duration: 320});
    popup = new maplibregl.Popup({maxWidth: '310px'}).setLngLat(center).setDOMContent(content).addTo(map);
  }

  function showPoint(event) {
    const feature = event.features[0];
    const p = feature.properties;
    const alternate = Number(p.rate) + Number(p.shift);
    const rows = [
      ['Position', event.features[0].geometry.coordinates.map(v => v.toFixed(4)).join(', ')],
      ['Radar tile', p.track + ' / ' + p.tile],
      ['Alternate reference', alternate.toFixed(1) + ' mm/year'],
      ['Accepted interferograms', p.pairs],
      ['Median coherence', Number(p.coherence).toFixed(2)],
      ['Pair residual RMS', Number(p.rms).toFixed(1) + ' mm'],
      ['Tested closure triangles', p.triangles]
    ];
    if ('omitMin' in p && 'omitMax' in p) {
      rows.push(['Rate after omitting dates',
        Number(p.omitMin).toFixed(1) + ' to ' + Number(p.omitMax).toFixed(1) + ' mm/year']);
    }
    const content = document.createElement('div');
    const heading = document.createElement('strong');
    const rate = Number(p.rate);
    const direction = rate < 0 ? ' away from the satellite' : rate > 0 ? ' toward the satellite' : '';
    heading.textContent = Math.abs(rate).toFixed(1) + ' mm/year' + direction;
    content.appendChild(heading);
    const period = document.createElement('div');
    period.textContent = formatDate(p.start) + ' to ' + formatDate(p.end);
    content.appendChild(period);
    const details = document.createElement('details');
    const summary = document.createElement('summary');
    summary.textContent = 'Measurement details';
    details.appendChild(summary);
    for (const [label, value] of rows) {
      const line = document.createElement('div');
      line.textContent = label + ' · ' + value;
      details.appendChild(line);
    }
    content.appendChild(details);
    popup?.remove();
    popup = new maplibregl.Popup({maxWidth: '320px'})
      .setLngLat(feature.geometry.coordinates).setDOMContent(content).addTo(map);
  }

  function formatDate(value) {
    return value.slice(0,4) + '-' + value.slice(4,6) + '-' + value.slice(6,8);
  }

  function updateStatus() {
    if (mode() === 'phase') {
      const quality = window.ABU_DHABI_PHASE_COVERAGE.quality;
      get('los-map-status').textContent = quality.triangles + ' three-date checks · ' +
        formatDate(quality.start) + ' to ' + formatDate(quality.end) +
        ' · Green shows where phase checks passed on at least two date groups.';
      return;
    }
    if (mode() === 'followup') {
      const count = flag => areas.features.filter(f => f.properties.flag === flag).length;
      get('los-map-status').textContent = count('priority') + ' priority areas · ' +
        count('limited') + ' with limited evidence · ' + count('unsupported') + ' unconfirmed';
      return;
    }
    const count = get('los-map-screen').checked
      ? packet.rows.filter(isCandidate).length : packet.rows.length;
    get('los-map-status').textContent = formatDate(packet.start) + ' to ' + formatDate(packet.end) +
      ' · Track ' + packet.track + ' · ' + count.toLocaleString() + ' locations shown';
  }

  function boot(basemap) {
    const container = get('los-interactive-map');
    if (!container || !window.maplibregl) return;
    if (map) {
      map.resize();
      activateMunicipalContext();
      return;
    }
    packets = (window.ABU_DHABI_LOS_SCREEN || []).filter(item => item.rows.length);
    const city = window.ABU_DHABI_LOS_CITY;
    const outlines = window.ABU_DHABI_LOS_AREAS;
    const audit = window.ABU_DHABI_LOS_AUDIT;
    packet = packets[0];
    if (!packet || !city || !outlines || !audit) {
      get('los-map-status').textContent = 'The LOS screening data file could not be loaded.';
      return;
    }
    const states = new Map(audit.areas.map(area => [area.area,area]));
    areas = {...outlines, features: outlines.features.map(feature => ({
      ...feature, properties: {...feature.properties,...states.get(feature.properties.label)}
    }))};
    const [west, south, east, north] = city.bounds;
    bounds = [[west, south], [east, north]];
    const features = makeFeatures([packet]);
    const tiles = get('los-map-tile');
    const coverage = window.ABU_DHABI_PHASE_COVERAGE || {type: 'FeatureCollection', features: []};
    for (const feature of areas.features) {
      const info = feature.properties;
      const button = document.createElement('button');
      button.type = 'button';
      button.className = 'button map-action';
      button.disabled = true;
      button.textContent = info.label + ' · ' + evidenceLabel[info.flag];
      button.addEventListener('click', () => showArea(info, true));
      get('los-area-list').appendChild(button);
    }
    tiles.disabled = true;
    for (const [index, item] of packets.entries()) {
      const option = document.createElement('option');
      option.value = index;
      option.textContent = item.start.slice(0,4) + '–' + item.end.slice(0,4) +
        ' · Track ' + item.track + (index === 0 ? ' (main record)' : '');
      tiles.appendChild(option);
    }
    updateStatus();
    try {
      map = new maplibregl.Map({
        container, bounds, fitBoundsOptions: {padding: fullView.padding},
        maxZoom: 16, minZoom: 7, dragRotate: false, pitchWithRotate: false,
        renderWorldCopies: false,
        style: {version: 8, sources: {
          imagery: {type: 'raster', tiles: basemap.tiles, tileSize: 256,
            maxzoom: basemap.maxzoom, attribution: basemap.attribution},
          emirate: {type: 'geojson', data: city.boundary},
          phase: {type: 'geojson', data: coverage},
          areas: {type: 'geojson', data: areas},
          los: {type: 'geojson', data: features}
        }, layers: [
          {id: 'background', type: 'background', paint: {'background-color': '#172936'}},
          {id: 'imagery', type: 'raster', source: 'imagery', paint: {'raster-fade-duration': 0}},
          {id: 'los-emirate-fill', type: 'fill', source: 'emirate',
            paint: {'fill-color': '#a5afb6', 'fill-opacity': 0.04}},
          {id: 'los-phase-fill', type: 'fill', source: 'phase', layout: {visibility: 'none'},
            paint: {'fill-color': ['match', ['get', 'category'],
              'passed', '#078477', 'single_pass', '#5aa5c8', 'closure_failed', '#d78a19', 'low_quality', '#ab6aac', '#9da7af'],
              'fill-opacity': ['match', ['get', 'category'], 'passed', 0.55, 0.82]}},
          {id: 'emirate', type: 'line', source: 'emirate',
            paint: {'line-color': '#f1e9d2', 'line-width': 1.4, 'line-opacity': 0.9}},
          {id: 'los-areas-fill', type: 'fill', source: 'areas',
            paint: {'fill-color': ['match', ['get', 'flag'], 'priority', '#ff991c', 'limited', '#dc773c', '#9da7af'],
              'fill-opacity': ['match', ['get', 'flag'], 'priority', 0.44, 'limited', 0.30, 0.16]}},
          {id: 'los-areas-casing', type: 'line', source: 'areas',
            paint: {'line-color': '#34220e', 'line-width': 4}},
          {id: 'los-areas-outline', type: 'line', source: 'areas',
            paint: {'line-color': ['match', ['get', 'flag'], 'priority', '#ffd142', 'limited', '#ff9c65', '#a4adb5'],
              'line-width': 2.2}},
          {id: 'los-points', type: 'circle', source: 'los', paint: {
            'circle-radius': pointRadius,
            'circle-color': ['interpolate', ['linear'], ['get', 'rate'],
              -12, '#a31930', -5, '#f18365', 0, '#fff7ed', 5, '#62b9e4', 12, '#095492'],
            'circle-stroke-width': 0, 'circle-opacity': 0.9
          }}
        ]}
      });
      map.addControl(new maplibregl.NavigationControl({showCompass: false}), 'top-left');
      map.addControl(new maplibregl.ScaleControl({unit: 'metric'}), 'bottom-left');
      map.addControl(new maplibregl.FullscreenControl(), 'top-right');
      map.on('load', () => {
        if (maplibregl.Marker) {
          for (const [index, feature] of areas.features.entries()) {
            const info = feature.properties;
            const label = document.createElement('button');
            label.type = 'button';
            label.className = 'los-area-marker';
            label.dataset.evidence = info.flag;
            label.textContent = index + 1;
            label.setAttribute('aria-label', 'Zoom to ' + info.label);
            label.addEventListener('click', event => {
              event.stopPropagation();
              showArea(info, true);
            });
            areaMarkers.push(new maplibregl.Marker({element: label, anchor: 'bottom', offset: [0, -3]})
              .setLngLat([info.lon, info.lat]));
          }
        }
        registerMunicipalityMap(map,'radar',{overview:()=>bounds,before:'los-areas-fill'});
        sourceReady = true;
        tiles.disabled = false;
        updateLayer();
      });
      map.on('click', showCoverage);
      map.on('click', 'los-points', showPoint);
      map.on('click', 'los-areas-fill', event => showArea(event.features[0].properties, false));
      map.on('mouseenter', 'los-areas-fill', () => { map.getCanvas().style.cursor = 'pointer'; });
      map.on('mouseleave', 'los-areas-fill', () => { map.getCanvas().style.cursor = ''; });
      map.on('mouseenter', 'los-points', () => { map.getCanvas().style.cursor = 'pointer'; });
      map.on('mouseleave', 'los-points', () => { map.getCanvas().style.cursor = ''; });
      get('los-map-screen').addEventListener('change', () => {
        setScreeningFilter();
        updateStatus();
      });
      function resetOverview(reframe) {
        tiles.value = '0';
        packet = packets[0];
        get('los-map-screen').checked = false;
        if (sourceReady) map.getSource('los').setData(makeFeatures([packet]));
        updateLayer();
        if(reframe || state.perspective==='2d')fitContextArea(map);
      }
      get('los-map-layer').addEventListener('change', () => resetOverview(false));
      get('los-map-fit').addEventListener('click', () => resetOverview(true));
      tiles.addEventListener('change', () => {
        popup?.remove();
        packet = packets[Number(tiles.value)];
        updateLayer();
        if (sourceReady) map.getSource('los').setData(makeFeatures([packet]));
        if(state.perspective==='2d')fitContextArea(map);
      });
    } catch (error) {
      get('los-map-status').textContent = 'The map could not start. Download the screening table to inspect the estimates.';
    }
  }

  window.AbuDhabiLosMap = {boot};
})();
