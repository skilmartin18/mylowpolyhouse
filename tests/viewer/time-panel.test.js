import assert from 'node:assert/strict';
import test from 'node:test';
import { createTimePanel, timePanelModel } from '../../viewer/src/widgets/time-panel.js';
import { DEFAULT_COORDS, formatTime, sunTimesForDate } from '../../viewer/src/scene/weather.js';

class Element {
  constructor(tag, ownerDocument) {
    this.tagName = tag;
    this.ownerDocument = ownerDocument;
    this.children = [];
    this.attributes = {};
    this.listeners = {};
  }
  set textContent(value) { this.text = String(value); this.children = []; }
  get textContent() { return (this.text ?? '') + this.children.map(node => node.textContent).join(''); }
  append(...nodes) { for (const node of nodes) { node.parent = this; this.children.push(node); } }
  setAttribute(name, value) { this.attributes[name] = value; }
  addEventListener(name, fn) { (this.listeners[name] ??= new Set()).add(fn); }
  remove() { if (this.parent) this.parent.children = this.parent.children.filter(node => node !== this); }
}

function fixture(t) {
  const listeners = new Map();
  const doc = {
    hidden: false,
    createElement: tag => new Element(tag, doc),
    addEventListener: (name, fn) => listeners.set(name, fn),
    removeEventListener: (name, fn) => { if (listeners.get(name) === fn) listeners.delete(name); },
  };
  t.mock.method(globalThis, 'setInterval', (fn, delay) => {
    assert.equal(delay, 1000);
    doc.tick = fn;
    return doc.timer = { unref() { doc.unrefed = true; } };
  });
  t.mock.method(globalThis, 'clearInterval', timer => { assert.equal(timer, doc.timer); doc.cleared = true; });
  const previous = globalThis.document;
  globalThis.document = doc;
  t.after(() => {
    if (previous === undefined) delete globalThis.document;
    else globalThis.document = previous;
  });
  return { doc, listeners, container: doc.createElement('main') };
}

test('topbar time shows browser-local time and date with estimated sun times and no card heading', t => {
  const { container, doc } = fixture(t);
  const instant = new Date(2026, 11, 12, 17, 53, 44);
  let updates = 0;
  const panel = createTimePanel({ container, now: () => instant, onUpdate: () => updates++ });
  t.after(() => panel.dispose());
  const model = panel.getModel();
  assert.equal(updates, 0);
  assert.equal(panel.element.tagName, 'section');
  assert.equal(panel.element.className, 'mlph-time');
  assert.equal(panel.element.attributes['aria-label'], 'Time and sun');
  assert.equal(model.time, new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' }).format(instant));
  assert.equal(model.date, new Intl.DateTimeFormat(undefined, {
    weekday: 'long', year: 'numeric', month: 'long', day: 'numeric',
  }).format(instant));
  const sun = sunTimesForDate(instant, DEFAULT_COORDS.lat, DEFAULT_COORDS.lon, -instant.getTimezoneOffset() / 60);
  assert.equal(model.sunriseLabel, formatTime(sun.sunrise));
  assert.equal(model.sunsetLabel, formatTime(sun.sunset));
  assert.equal(model.tzOffsetHours, -instant.getTimezoneOffset() / 60);
  assert.match(panel.element.textContent, /Sunrise \(est\.\).*Sunset \(est\.\)/);
  assert.match(panel.element.children[1].title, /Estimated.*browser/);
  assert.equal(panel.element.children.some(child => child.tagName === 'h2'), false);
  assert.equal(panel.element.children[0].children[0].tagName, 'time');
  assert.equal(panel.element.children[0].children[0].attributes.datetime, instant.toISOString());
  assert.equal(doc.unrefed, true);
  let stopped = 0;
  for (const handler of panel.element.listeners.pointerdown) handler({ stopPropagation: () => stopped++ });
  assert.equal(stopped, 1);
});

test('ticks skip unchanged minutes, refresh at midnight and use changed coordinates immediately', t => {
  const { container, doc } = fixture(t);
  let instant = new Date(2026, 5, 20, 23, 59, 58);
  let coords = { lat: 20, lon: -instant.getTimezoneOffset() / 4 };
  const updates = [];
  let panel;
  panel = createTimePanel({
    container, now: () => instant, getCoordinates: () => coords,
    onUpdate: model => {
      assert.match(panel.element.textContent, new RegExp(model.time));
      updates.push(model);
    },
  });
  t.after(() => panel.dispose());
  const original = panel.getModel();
  instant = new Date(2026, 5, 20, 23, 59, 59);
  doc.tick();
  assert.equal(panel.getModel(), original);
  assert.equal(updates.length, 0);
  instant = new Date(2026, 5, 21, 0, 0, 0);
  doc.tick();
  assert.notEqual(panel.getModel().date, original.date);
  assert.notEqual(panel.getModel().sunrise, original.sunrise);
  assert.equal(updates.length, 1);
  assert.equal(panel.getModel().sunrise, timePanelModel(new Date(2026, 5, 21, 12), coords).sunrise);
  coords = { lat: 0, lon: 90 };
  panel.update({ hour: 12, date: '2000-01-01' });
  assert.equal(panel.getModel().lat, 0);
  assert.equal(panel.getModel().lon, 90);
  assert.equal(panel.getModel().date, timePanelModel(instant).date);
  assert.equal(updates.length, 2);
  panel.update();
  assert.equal(updates.length, 2);
});

test('polar day and night have no fabricated sunrise or sunset', t => {
  const { container } = fixture(t);
  let instant = new Date(2026, 5, 21, 12);
  const panel = createTimePanel({ container, now: () => instant, getCoordinates: () => ({ lat: 89, lon: 0 }) });
  t.after(() => panel.dispose());
  assert.equal(panel.getModel().alwaysDay, true);
  assert.equal(panel.getModel().sunrise, null);
  assert.equal(panel.getModel().sunset, null);
  assert.match(panel.element.textContent, /Sunrise \(est\.\)NoneSunset \(est\.\)NonePolar day/);
  instant = new Date(2026, 11, 21, 12);
  panel.update();
  assert.equal(panel.getModel().alwaysNight, true);
  assert.equal(panel.getModel().sunrise, null);
  assert.equal(panel.getModel().sunset, null);
  assert.match(panel.element.textContent, /Polar night - no sunrise or sunset/);
});

test('visibility refreshes the clock and disposal removes the timer, document listener and element', t => {
  const { container, doc, listeners } = fixture(t);
  let instant = new Date(2026, 0, 1, 12, 0);
  let updates = 0;
  const panel = createTimePanel({ container, now: () => instant, onUpdate: () => updates++ });
  const initial = panel.getModel();
  instant = new Date(2026, 0, 1, 12, 5);
  doc.hidden = true;
  listeners.get('visibilitychange')();
  assert.equal(panel.getModel(), initial);
  doc.hidden = false;
  listeners.get('visibilitychange')();
  assert.equal(updates, 1);
  const last = panel.getModel();
  panel.dispose();
  panel.dispose();
  assert.equal(doc.cleared, true);
  assert.equal(listeners.size, 0);
  assert.equal(container.children.length, 0);
  instant = new Date(2026, 0, 2, 12);
  doc.tick();
  panel.update();
  assert.equal(panel.getModel(), last);
  assert.equal(updates, 1);
});

test('invalid coordinates fall back to defaults and absent container is supported', t => {
  fixture(t);
  const panel = createTimePanel({ getCoordinates: () => ({ lat: NaN, lon: Infinity }) });
  t.after(() => panel.dispose());
  assert.equal(panel.getModel().lat, DEFAULT_COORDS.lat);
  assert.equal(panel.getModel().lon, DEFAULT_COORDS.lon);
  const fallback = timePanelModel(new Date(2026, 1, 1), null);
  assert.equal(fallback.lat, DEFAULT_COORDS.lat);
  assert.equal(fallback.lon, DEFAULT_COORDS.lon);
});
