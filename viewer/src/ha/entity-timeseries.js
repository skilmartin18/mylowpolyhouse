import { formatNumericValue } from '../lib/widget-utils.js';

const HOUR = 60 * 60 * 1000;

export function numericEntityValue(entity) {
  const state = entity?.state;
  if (typeof state === 'number') return Number.isFinite(state) ? state : null;
  if (typeof state !== 'string' || !/^[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i.test(state.trim())) return null;
  const value = Number(state);
  return Number.isFinite(value) ? value : null;
}

function unitFor(entity) {
  return typeof entity?.attributes?.unit_of_measurement === 'string' ? entity.attributes.unit_of_measurement : '';
}

export function createEntityTimeseriesHistory({ now = Date.now, maxSamples = 720, windowMs = HOUR } = {}) {
  const records = new Map();
  let revision = 0;
  function prune(record, time) {
    const samples = record.samples.filter(sample => sample.time >= time - windowMs).slice(-maxSamples);
    if (samples.length !== record.samples.length) {
      record.samples = samples;
      record.revision = ++revision;
    }
  }
  return {
    observe(entityId, entity) {
      const time = now();
      const value = numericEntityValue(entity);
      const unit = unitFor(entity);
      let record = records.get(entityId);
      if (!record) {
        record = { samples: [], unit, lastKey: null, lastUpdated: null, revision: 0 };
        records.set(entityId, record);
      }
      prune(record, time);
      const updated = Date.parse(entity?.last_updated);
      if (Number.isFinite(updated) && record.lastUpdated !== null && updated < record.lastUpdated) return;
      const previous = record.samples.at(-1);
      const observationDue = value !== null && (!previous || previous.value === null || time - previous.time >= 5000);
      if (Number.isFinite(updated) && updated === record.lastUpdated && unit === record.unit && !observationDue) return;
      if (value !== null && unit !== record.unit) {
        record.samples = [];
        record.unit = unit;
        record.lastKey = null;
      }
      const key = JSON.stringify([entity?.last_updated ?? null, entity?.state ?? null, unit]);
      if (key === record.lastKey && !observationDue) return;
      record.lastKey = key;
      if (Number.isFinite(updated)) record.lastUpdated = updated;
      // Times are observation times: an initial cached HA state is not Recorder history.
      record.samples.push({ time, value });
      record.revision = ++revision;
      prune(record, time);
    },
    version(entityId) {
      const record = records.get(entityId);
      if (!record) return 0;
      prune(record, now());
      return record.revision;
    },
    read(entityId) {
      const record = records.get(entityId);
      if (!record) return { samples: [], unit: '' };
      prune(record, now());
      return { samples: record.samples.map(sample => ({ ...sample })), unit: record.unit };
    },
    retain(entityIds) {
      const keep = new Set(entityIds);
      for (const id of records.keys()) if (!keep.has(id)) records.delete(id);
    },
    clear() { records.clear(); },
  };
}

function html(tag, text) {
  const node = document.createElement(tag);
  if (text !== undefined) node.textContent = text;
  return node;
}

function svg(tag, attributes = {}, text) {
  const node = document.createElementNS('http://www.w3.org/2000/svg', tag);
  for (const [key, value] of Object.entries(attributes)) node.setAttribute(key, String(value));
  if (text !== undefined) node.textContent = text;
  return node;
}

const timeFormat = new Intl.DateTimeFormat(undefined, { hour: '2-digit', minute: '2-digit', second: '2-digit' });
const valueLabel = value => formatNumericValue(value);
const timeLabel = time => timeFormat.format(time);
const rendered = new WeakMap();

export function renderEntityTimeseries(container, { entityId, entity, history }) {
  const version = history.version(entityId);
  const value = numericEntityValue(entity);
  const unavailable = !entity || ['unknown', 'unavailable'].includes(entity.state);
  const previous = rendered.get(container);
  if (previous?.history === history && previous.entityId === entityId && previous.version === version
    && previous.value === value && previous.unavailable === unavailable && container.children.length) return;
  rendered.set(container, { history, entityId, version, value, unavailable });
  container.replaceChildren();
  container.setAttribute('aria-label', 'Time series');
  container.style.cssText = 'margin:12px 0;padding:10px;border:1px solid var(--binding-rule,#d6dacb);border-radius:9px;background:var(--binding-paper,#f9f8ef)';
  const heading = html('strong', 'Time series');
  const hint = html('p', 'Live history since page opened - last hour, up to 720 samples. Times show when values were observed.');
  hint.style.cssText = 'font-size:11px;opacity:.8;margin:4px 0 8px';
  container.append(heading, hint);
  const { samples, unit } = history.read(entityId);
  const numeric = samples.filter(sample => sample.value !== null);
  const status = html('p', unavailable ? 'Entity unavailable - waiting for a numeric value.'
    : value === null ? 'Current state is not numeric. Waiting for a numeric value.'
      : numeric.length < 2 ? 'One numeric sample - waiting for more live values.'
        : `${numeric.length} numeric samples${unit ? ` (${unit})` : ''}`);
  status.style.cssText = 'font-size:12px;margin:4px 0';
  status.setAttribute('role', 'status');
  container.append(status);
  if (!numeric.length) {
    if (!unavailable && value !== null) status.textContent = 'Waiting for live numeric samples.';
    return;
  }
  const first = samples[0].time;
  const last = samples.at(-1).time;
  let low = Math.min(...numeric.map(sample => sample.value));
  let high = Math.max(...numeric.map(sample => sample.value));
  if (low === high) {
    const padding = Math.max(Math.abs(low) * 0.05, 1);
    low = Number.isFinite(low - padding) ? low - padding : low;
    high = Number.isFinite(high + padding) ? high + padding : high;
  }
  // Normalize before subtraction so even finite values near Number.MAX_VALUE plot safely.
  const magnitude = Math.max(Math.abs(low), Math.abs(high), 1);
  const x = time => first === last ? 195 : 64 + (time - first) / (last - first) * 262;
  const y = number => 132 - (number / magnitude - low / magnitude) / (high / magnitude - low / magnitude) * 106;
  const chart = svg('svg', { viewBox: '0 0 344 182', width: '100%', role: 'img', 'aria-label':
    `${entityId}: ${numeric.length} numeric samples${unit ? ` in ${unit}` : ''}. Observed ${timeLabel(first)} to ${timeLabel(last)}. Minimum ${valueLabel(Math.min(...numeric.map(sample => sample.value)))}; maximum ${valueLabel(Math.max(...numeric.map(sample => sample.value)))}. Gaps indicate non-numeric or unavailable states.` });
  chart.style.cssText = 'display:block;overflow:visible;font:10px system-ui,sans-serif;color:var(--binding-ink,#263b2b)';
  chart.append(svg('title', {}, `Live numeric values for ${entityId}`));
  chart.append(svg('desc', {}, 'Live-session observations only, not Home Assistant Recorder history. Horizontal axis: observation time. Vertical axis: numeric value. Isolated dots are individual samples; lines do not cross unavailable values.'));
  chart.append(svg('text', { x: 64, y: 12, fill: 'currentColor' }, unit ? `Value (${unit})` : 'Value'));
  for (const [number, label] of [[high, high], [(low / 2 + high / 2), low / 2 + high / 2], [low, low]]) {
    const position = y(number);
    chart.append(svg('line', { x1: 64, x2: 326, y1: position, y2: position, stroke: 'currentColor', 'stroke-opacity': 0.14 }));
    chart.append(svg('text', { x: 58, y: position + 3, 'text-anchor': 'end', fill: 'currentColor' }, valueLabel(label)));
  }
  let path = '';
  let connected = false;
  for (const sample of samples) {
    if (sample.value === null) { connected = false; continue; }
    path += `${connected ? 'L' : 'M'}${x(sample.time).toFixed(2)},${y(sample.value).toFixed(2)} `;
    connected = true;
  }
  chart.append(svg('path', { d: path.trim(), fill: 'none', stroke: '#347d88', 'stroke-width': 2, 'stroke-linejoin': 'round' }));
  for (const sample of numeric) {
    const dot = svg('circle', { cx: x(sample.time), cy: y(sample.value), r: numeric.length === 1 ? 4 : 2, fill: '#347d88' });
    dot.append(svg('title', {}, `${timeLabel(sample.time)}: ${valueLabel(sample.value)}${unit ? ` ${unit}` : ''}`));
    chart.append(dot);
  }
  chart.append(svg('text', { x: 64, y: 150, fill: 'currentColor' }, timeLabel(first)));
  if (last !== first) chart.append(svg('text', { x: 326, y: 150, 'text-anchor': 'end', fill: 'currentColor' }, timeLabel(last)));
  chart.append(svg('text', { x: 195, y: 173, 'text-anchor': 'middle', fill: 'currentColor' }, 'Observation time (local)'));
  container.append(chart);
}
