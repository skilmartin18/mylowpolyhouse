import { createEntityPicker } from '../ha/entity-picker.js';
import { getWeatherPanelConfig, WEATHER_ITEMS } from '../ha/current-weather.js';

const SOURCES = [
  ['entityId', 'Weather entity', 'weather.home'],
];

export function createWeatherSettings({ container, provider, getConfig, onChange, canConfigure = () => true }) {
  const form = document.createElement('form');
  form.className = 'weather-sources';
  const fields = new Map(), pickers = [];
  const choices = new Map();
  let saving = false;
  for (const [key, name, placeholder] of SOURCES) {
    const label = document.createElement('label');
    label.textContent = name;
    const input = document.createElement('input');
    input.type = 'text';
    input.placeholder = placeholder;
    input.setAttribute('aria-label', name);
    label.append(input);
    form.append(label);
    fields.set(key, input);
    pickers.push(createEntityPicker(input, { provider, onSelect: id => { input.value = id; } }));
  }
  const items = document.createElement('fieldset');
  items.className = 'weather-items';
  const legend = document.createElement('legend');
  legend.textContent = 'Show weather items';
  items.append(legend);
  for (const { id, label: name } of WEATHER_ITEMS) {
    const label = document.createElement('label');
    const checkbox = document.createElement('input');
    checkbox.type = 'checkbox';
    checkbox.setAttribute('aria-label', `Show ${name.toLowerCase()}`);
    const text = document.createElement('span');
    text.textContent = name;
    label.append(checkbox, text);
    items.append(label);
    choices.set(id, checkbox);
  }
  const hint = document.createElement('p');
  hint.textContent = 'Select the readings to show. Items not reported by your weather entity display as unavailable.';
  form.append(items, hint);
  const submit = document.createElement('button');
  submit.type = 'submit';
  submit.textContent = 'Apply weather configuration';
  const status = document.createElement('output');
  status.setAttribute('role', 'status');
  form.append(submit, status);
  form.addEventListener('submit', event => {
    event.preventDefault();
    if (saving) return;
    const config = Object.fromEntries([...fields].map(([key, input]) => [key, input.value.trim()]));
    config.visibleItems = [...choices].filter(([, checkbox]) => checkbox.checked).map(([id]) => id);
    saving = true;
    syncEnabled();
    Promise.resolve().then(async () => {
      if (!canConfigure()) throw new Error('Weather configuration is temporarily unavailable.');
      for (const [key, name] of SOURCES) {
        if (config[key] && !/^[a-z][a-z0-9_]*\.[a-z0-9_]+$/.test(config[key])) throw new Error(`Invalid entity ID for ${name.toLowerCase()}.`);
      }
      await onChange(config);
      status.textContent = 'Weather configuration saved.';
    }).catch(error => { status.textContent = error.message; })
      .finally(() => { saving = false; syncEnabled(); });
  });
  function syncEnabled() {
    for (const input of fields.values()) input.disabled = !canConfigure() || saving;
    for (const checkbox of choices.values()) checkbox.disabled = !canConfigure() || saving;
    submit.disabled = !canConfigure() || saving;
    for (const picker of pickers) picker.refresh();
  }
  function refresh() {
    if (!saving) {
      const config = getWeatherPanelConfig(getConfig());
      for (const [key, input] of fields) {
        input.value = config[key];
      }
      for (const [id, checkbox] of choices) checkbox.checked = config.visibleItems.includes(id);
    }
    syncEnabled();
  }
  container.append(form);
  refresh();
  return { refresh, dispose() { for (const picker of pickers) picker.dispose(); form.remove(); } };
}
