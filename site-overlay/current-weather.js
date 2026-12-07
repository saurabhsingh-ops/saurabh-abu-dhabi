'use strict';

window.AbuDhabiWeather = (() => {
  const locations = {
    'abu-dhabi': [24.466, 54.373],
    'al-ain': [24.207, 55.751],
    liwa: [23.143, 53.767],
    ruwais: [24.108, 52.733]
  };
  const panel = document.getElementById('current-weather');
  const location = panel.querySelector('#weather-location');
  const status = panel.querySelector('#weather-status');
  const refreshButton = panel.querySelector('#weather-refresh');
  const precipitationLabel = panel.querySelector('#weather-precipitation-label');
  const readings = [...panel.querySelectorAll('[data-weather-value]')];
  const cache = new Map();
  const refreshInterval = 15 * 60_000;
  const maxCurrentAge = 45 * 60_000;
  const formatTime = new Intl.DateTimeFormat('en-GB', {
    timeZone:'Asia/Dubai', day:'numeric', month:'short', hour:'2-digit', minute:'2-digit'
  });
  const compass = ['N','NNE','NE','ENE','E','ESE','SE','SSE','S','SSW','SW','WSW','W','WNW','NW','NNW'];
  let activeRequest = null;
  let timer = null;

  function showWeather(report, message) {
    for (const reading of readings) {
      const field = reading.dataset.weatherValue;
      const value = report?.current[field];
      if (!Number.isFinite(value)) {
        reading.textContent = '—';
        continue;
      }
      const unit = report.current_units[field] || '';
      if (field === 'wind_direction_10m') {
        const degrees = Math.round(value) % 360;
        reading.textContent = compass[Math.round(degrees / 22.5) % 16] + ' · ' + degrees + '°';
      } else {
        const decimals = field === 'soil_moisture_0_to_1cm' ? 3 : 1;
        const number = value.toLocaleString('en', {maximumFractionDigits: decimals});
        reading.textContent = unit === '%' ? number + unit : (number + ' ' + unit).trim();
      }
    }
    const interval = report?.current.interval;
    precipitationLabel.textContent = Number.isFinite(interval) && interval > 0
      ? 'Precipitation · last ' + interval / 60 + ' min'
      : 'Precipitation';
    const place = location.selectedOptions[0].textContent;
    if (!report) {
      status.textContent = place + ' · ' + message;
      return;
    }
    const validAt = report.current.time * 1000;
    const age = Date.now() - validAt;
    const currency = age > maxCurrentAge ? 'Previous model estimate' : 'Model estimate';
    status.textContent = place + ' · ' + currency + ' · ' + formatTime.format(validAt) + ' GST'
      + (message ? ' · ' + message : '');
  }

  async function refresh(force = false) {
    const id = location.value;
    if (activeRequest?.id === id) return;
    activeRequest?.controller.abort();
    activeRequest = null;

    const previous = cache.get(id);
    if (!force && previous && Date.now() - previous.fetchedAt < refreshInterval) {
      refreshButton.disabled = false;
      showWeather(previous.report);
      return;
    }

    const [latitude, longitude] = locations[id];
    const url = new URL('https://api.open-meteo.com/v1/forecast');
    url.search = new URLSearchParams({
      latitude, longitude, current: readings.map(reading => reading.dataset.weatherValue).join(','),
      timezone:'Asia/Dubai', timeformat:'unixtime'
    });
    const controller = new AbortController();
    const request = {id, controller};
    activeRequest = request;
    refreshButton.disabled = true;
    showWeather(previous?.report, 'Updating…');
    const timeout = window.setTimeout(() => controller.abort(), 30_000);

    try {
      const response = await fetch(url, {signal: controller.signal, cache:'no-store'});
      if (!response.ok) throw new Error('Weather API returned ' + response.status);
      const report = await response.json();
      if (!Number.isFinite(report.current?.time) || !report.current_units
        || !readings.some(reading => Number.isFinite(report.current[reading.dataset.weatherValue]))) {
        throw new Error('Weather response has no valid current readings');
      }
      if (activeRequest !== request) return;
      cache.set(id, {report, fetchedAt: Date.now()});
      showWeather(report);
    } catch (error) {
      if (activeRequest === request) {
        console.debug('Weather update unavailable', error.message);
        showWeather(previous?.report, controller.signal.aborted ? 'Weather request timed out' : 'Weather update unavailable');
      }
    } finally {
      window.clearTimeout(timeout);
      if (activeRequest === request) {
        activeRequest = null;
        refreshButton.disabled = false;
      }
    }
  }

  refreshButton.addEventListener('click', () => refresh(true));
  location.addEventListener('change', () => refresh());
  document.addEventListener('visibilitychange', () => {
    if (!document.hidden && !panel.closest('[hidden]')) refresh();
  });

  function open() {
    refresh();
    timer ??= window.setInterval(() => {
      if (!document.hidden && !panel.closest('[hidden]')) refresh(true);
    }, refreshInterval);
  }

  return {open};
})();
