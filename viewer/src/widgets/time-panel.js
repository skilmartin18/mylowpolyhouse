import { DEFAULT_COORDS, formatTime, sunTimesForDate } from '../scene/weather.js';
import { el, isolatePointers } from '../lib/widget-utils.js';

const SUN_HELP = 'Estimated sun times for the configured location, shown in browser local time.';

function coordinates(value) {
  return {
    lat: Number.isFinite(value?.lat) ? Math.max(-90, Math.min(90, value.lat)) : DEFAULT_COORDS.lat,
    lon: Number.isFinite(value?.lon) ? Math.max(-180, Math.min(180, value.lon)) : DEFAULT_COORDS.lon,
  };
}

export function timePanelModel(date, location = {}) {
  const { lat, lon } = coordinates(location);
  const tzOffsetHours = -date.getTimezoneOffset() / 60;
  // Use one stable daytime instant so the solar day cannot depend on the clock hour.
  const solarDate = new Date(date.getFullYear(), date.getMonth(), date.getDate(), 12);
  const sun = sunTimesForDate(solarDate, lat, lon, tzOffsetHours);
  const polar = sun.alwaysDay ? 'Polar day - no sunrise or sunset'
    : sun.alwaysNight ? 'Polar night - no sunrise or sunset' : null;
  return {
    time: new Intl.DateTimeFormat(undefined, { hour: 'numeric', minute: '2-digit' }).format(date),
    date: new Intl.DateTimeFormat(undefined, { weekday: 'long', year: 'numeric', month: 'long', day: 'numeric' }).format(date),
    lat, lon, tzOffsetHours,
    sunrise: polar ? null : sun.sunrise,
    sunset: polar ? null : sun.sunset,
    alwaysDay: sun.alwaysDay,
    alwaysNight: sun.alwaysNight,
    sunriseLabel: polar ? 'None' : formatTime(sun.sunrise),
    sunsetLabel: polar ? 'None' : formatTime(sun.sunset),
    polar,
  };
}

export function createTimePanel({
  container, getCoordinates = () => ({}), now = () => new Date(), onUpdate = () => {},
} = {}) {
  const element = el('section', null, 'mlph-time');
  element.setAttribute('aria-label', 'Time and sun');
  isolatePointers(element);
  const primary = el('div', null, 'mlph-time-primary');
  const clock = el('time', null, 'mlph-time-time');
  const dateLabel = el('span', null, 'mlph-time-date');
  const metrics = el('dl', null, 'mlph-time-metrics');
  metrics.title = SUN_HELP;
  metrics.setAttribute('aria-label', 'Estimated sunrise and sunset, browser local time');
  const sunrise = el('dd');
  const sunset = el('dd');
  const polarLabel = el('span');
  const sunriseGroup = el('div');
  const sunsetGroup = el('div');
  primary.append(clock, dateLabel);
  element.append(primary, metrics, polarLabel);
  sunriseGroup.append(el('dt', 'Sunrise (est.)'), sunrise);
  sunsetGroup.append(el('dt', 'Sunset (est.)'), sunset);
  metrics.append(sunriseGroup, sunsetGroup);
  container?.append(element);
  const ownerDocument = element.ownerDocument ?? document;
  let model;
  let lastKey;
  let disposed = false;

  function refresh(notify) {
    if (disposed) return model;
    const instant = now();
    const location = coordinates(getCoordinates());
    const key = [
      instant.getFullYear(), instant.getMonth(), instant.getDate(),
      instant.getHours(), instant.getMinutes(), instant.getTimezoneOffset(),
      location.lat, location.lon,
    ].join(':');
    if (key === lastKey) return model;
    lastKey = key;
    model = timePanelModel(instant, location);
    clock.textContent = model.time;
    clock.setAttribute('datetime', instant.toISOString());
    dateLabel.textContent = model.date;
    sunrise.textContent = model.sunriseLabel;
    sunset.textContent = model.sunsetLabel;
    polarLabel.textContent = model.polar ?? '';
    polarLabel.hidden = !model.polar;
    if (notify) onUpdate(model);
    return model;
  }

  function update() { return refresh(true); }
  function onVisibilityChange() {
    if (!ownerDocument.hidden) update();
  }
  refresh(false);
  const timer = setInterval(update, 1000);
  timer.unref?.();
  ownerDocument.addEventListener('visibilitychange', onVisibilityChange);
  return {
    element, update,
    getModel: () => model,
    dispose() {
      if (disposed) return;
      disposed = true;
      clearInterval(timer);
      ownerDocument.removeEventListener('visibilitychange', onVisibilityChange);
      element.remove();
    },
  };
}
