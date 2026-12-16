import { createEntitySource } from '../ha/binding-ui.js';
import { currentWeather, getWeatherPanelConfig, WEATHER_ITEMS } from '../ha/current-weather.js';
import { el, installWidgetStyle, isolatePointers, metricText } from '../lib/widget-utils.js';

export function weatherConditionLabel(condition) {
  if (condition === 'partlycloudy') return 'Partly cloudy';
  return condition ? String(condition).replace(/[-_]+/g, ' ') : 'Weather unavailable';
}

export function weatherDateLabel(instant, { timeZone = 'UTC', locale, hourly = false } = {}) {
  if (!instant || !Number.isFinite(Date.parse(instant))) return 'Time unavailable';
  return new Intl.DateTimeFormat(locale, {
    timeZone, ...(hourly ? { weekday: 'short', hour: 'numeric', minute: '2-digit', timeZoneName: 'short' }
      : { weekday: 'short', day: 'numeric', month: 'short' }),
  }).format(new Date(instant));
}

export function weatherStatusLabel(model) {
  if (model.error) return `Weather error: ${model.error}`;
  if (!model.entityId && !model.available) return 'Weather not linked';
  if (model.connected === false) return 'Disconnected - last known observation';
  if (!model.available) return model.entityId ? 'Weather unavailable' : 'Weather not linked';
  if (model.stale) return 'Stale - last known observation';
  return model.observedAt ? `Updated ${weatherDateLabel(model.observedAt, { ...model, hourly: true })}` : 'Update time not provided';
}

export function createWeatherWidget(container) {
  const uninstallStyle = installWidgetStyle(new URL('./weather-widget.css', import.meta.url));
  const card = el('section', null, 'mlph-weather');
  card.setAttribute('aria-label', 'Current weather');
  isolatePointers(card);
  const condition = el('strong', 'Not configured', 'mlph-weather-condition');
  const measurements = el('dl', null, 'mlph-weather-metrics');
  const status = el('p', null, 'mlph-weather-status');
  status.setAttribute('role', 'status');
  card.append(el('h2', 'Weather'), condition, measurements, status);
  container.append(card);
  let binding = null;
  let model = currentWeather({});
  let disposed = false;

  function render() {
    if (disposed) return;
    const scroller = card.parentElement ?? card;
    const scrollTop = scroller.scrollTop;
    condition.hidden = !model.visibleItems.includes('condition');
    condition.textContent = !model.entityId ? 'Not configured'
      : model.available ? weatherConditionLabel(model.condition) : '—';
    measurements.replaceChildren();
    for (const item of WEATHER_ITEMS.filter(item => item.attribute && model.visibleItems.includes(item.id))) {
      const measurement = model.metrics[item.id];
      const className = item.id === 'temperature' ? 'mlph-weather-temp' : item.id === 'windSpeed' ? 'mlph-weather-wind' : '';
      const node = el('dd', null, className);
      node.textContent = !measurement.sourceId ? '—' : measurement.value === null ? '—'
        : typeof measurement.value === 'string' ? measurement.value : metricText(measurement.value, measurement.unit);
      node.title = !measurement.sourceId ? 'No entity selected'
        : measurement.value === null ? 'Reading unavailable' : measurement.sourceId;
      measurements.append(el('dt', item.label), node);
    }
    measurements.hidden = !measurements.children.length;
    condition.title = model.entityId || 'No entity selected';
    status.textContent = model.error ? `Weather: ${model.error}`
      : model.connected === false ? (model.available ? 'Reconnecting · showing last known reading' : 'Home Assistant disconnected') : '';
    status.hidden = !status.textContent;
    scroller.scrollTop = scrollTop;
  }
  function stopBinding(active) {
    active.disposed = true;
    void active.source.dispose();
    void active.connection.then(stop => stop?.()).catch(error => console.error('Weather subscription cleanup failed', error));
  }
  function bind(options = {}) {
    if (binding) stopBinding(binding);
    const config = getWeatherPanelConfig(options.getConfig?.() ?? options.config);
    const ids = config.entityId ? [config.entityId] : [];
    let states = {}, connected = true, error = null;
    const active = { disposed: false };
    const emit = () => {
      if (active.disposed || disposed || binding !== active) return;
      model = currentWeather(states, config, { connected, error });
      render();
      options.onUpdate?.(model);
    };
    active.source = createEntitySource({
      provider: options.provider,
      getEntities: () => options.provider.getEntities({ ids }),
      onChange(next) {
        if (connected) states = next;
        error = null;
        emit();
      },
      onError(message) { error = message; emit(); },
    });
    binding = active;
    active.connection = Promise.resolve().then(() => {
      if (active.disposed || !options.provider?.subscribeConnectionStatus) return;
      return options.provider.subscribeConnectionStatus(status => {
        connected = typeof status === 'string' ? status === 'connected' : status.connected === true;
        emit();
      });
    }).catch(failure => { error = failure.message; connected = false; emit(); });
    emit();
    if (!ids.length) return Promise.resolve();
    return Promise.all([active.source.refresh(), active.source.subscribe(ids), active.connection]).then(() => {});
  }
  render();
  return {
    element: card, bind,
    getModel: () => model,
    update(options = {}) {
      if (options.provider || options.getConfig || options.config) return bind(options);
    },
    setVisible(value) { card.hidden = !value; },
    bindProvider(provider, config = {}, options = {}) {
      void bind({ ...options, provider, config });
      const active = binding;
      return () => {
        if (active.disposed) return;
        stopBinding(active);
        if (binding === active) {
          binding = null;
          model = currentWeather({});
          render();
        }
      };
    },
    dispose() {
      disposed = true;
      if (binding) stopBinding(binding);
      card.remove();
      uninstallStyle();
    },
  };
}
