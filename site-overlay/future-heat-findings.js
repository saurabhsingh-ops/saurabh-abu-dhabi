'use strict';

let futureHeatFindingsKey = null;

function dayNightHeatOverlap(record, index) {
  const day = record.grid.day.classes;
  const night = record.grid.night.classes;
  let total = 0, assessed = 0, overlap = 0;
  index.support_indices.forEach((cell, offset) => {
    const area = index.support_weights[offset];
    total += area;
    const d = day[cell], n = night[cell];
    const classified = code => Number.isInteger(code) && code >= 0 && code <= 3;
    if (!classified(d) || !classified(n)) return;
    assessed += area;
    if ((d === 1 || d === 2) && (n === 1 || n === 2)) overlap += area;
  });
  return {
    percent:total > 0 && assessed > 0 ? overlap / total * 100 : null,
    assessedPercent:total > 0 ? assessed / total * 100 : null
  };
}

function renderFutureHeatFindings() {
  const panel = $('#future-heat-findings');
  if (!panel || state.view !== 'climate') return;
  panel.hidden = state.climateMeasure === 'validation';
  if (panel.hidden) return;

  const key = futureLstKey();
  if (key === futureHeatFindingsKey) return;
  futureHeatFindingsKey = key;
  const summary = futureHotAreaIndex().records?.find(record => record.key === key);
  const status = $('#future-heat-findings-status');
  const content = $('#future-heat-findings-content');
  $('#future-heat-summary-values').hidden = !summary;
  content.hidden = !summary;
  if (!summary) {
    status.textContent = 'Future heat findings are unavailable for this selection.';
    return;
  }

  const projection = futureLstIndex().records?.find(record => record.key === key);
  const algorithm = futureLstIndex().algorithms?.find(model => model.id === summary.algorithm);
  const pathway = summary.scenario === 'ssp245' ? 'SSP2-4.5' : 'SSP5-8.5';
  status.textContent = 'Whole Abu Dhabi Emirate · '+summary.period_label+' · '+pathway+' · '+(algorithm?.name || summary.algorithm);
  const percent = value => Number.isFinite(value) ? f(value,1)+'%' : '—';
  for (const when of ['day','night']) {
    const result = summary.summary[when];
    const newly = result.newly_hot_percent_land;
    const benchmark = futureHotAreaIndex().metadata['threshold_'+when+'_c'];
    $('#future-heat-'+when+'-percent').textContent = percent(result.future_hot_percent_land);
    $('#future-heat-'+when+'-new').textContent = percent(newly)+' of land newly reaches '+f(benchmark,2)+' °C or higher.';
  }
  $('#future-heat-overlap').textContent = '…';
  $('#future-heat-overlap-note').textContent = 'Checking overlap on the same land cells…';
  const dayOod = projection?.summary.day.ood_percent;
  const nightOod = projection?.summary.night.ood_percent;
  $('#future-heat-confidence').textContent = Number.isFinite(dayOod) && Number.isFinite(nightOod)
    ? 'Climate inputs fall outside the historical training range on '+percent(dayOod)+' of assessed daytime land and '+percent(nightOod)+' of assessed nighttime land.'
    : 'Historical model validation does not establish future accuracy.';
  loadFutureHotAreas(key).then(record => {
    if (futureHeatFindingsKey !== key) return;
    const paired = dayNightHeatOverlap(record,data.regional_index);
    $('#future-heat-overlap').textContent = percent(paired.percent);
    $('#future-heat-overlap-note').textContent = paired.percent === null
      ? 'No land cells have both projections available.'
      : percent(paired.assessedPercent)+' of mapped land was assessed for both benchmarks.';
  }).catch(() => {
    if (futureHeatFindingsKey !== key) return;
    futureHeatFindingsKey = null;
    $('#future-heat-overlap').textContent = '—';
    $('#future-heat-overlap-note').textContent = 'Paired results could not load for this selection.';
  });
}

document.querySelectorAll('[data-future-heat-map]').forEach(button => {
  button.addEventListener('click',() => {
    state.climateMeasure = 'lst';
    $('#climate-measure').value = state.climateMeasure;
    state.futureLayer = 'hotareas';
    const target = $('#future-target-buttons [data-future-target="'+button.dataset.futureHeatMap+'"]');
    target.click();
    const mapPanel = $('#future-lst-map-panel');
    mapPanel.focus({preventScroll:true});
    mapPanel.scrollIntoView?.({block:'start'});
  });
});
