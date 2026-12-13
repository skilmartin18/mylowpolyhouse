import { describeEntity, ENTITY_ID_PATTERN, getEntityControls, normalizeEntityStates } from './domain-adapters.js';
import { ensureBindingStyles, createEntitySource } from './binding-ui.js';
import { formatNumericValue } from '../lib/widget-utils.js';
import { createUuid } from '../lib/uuid.js';

export function filterEntityCandidates(entities, query = '', metadata = {}) {
  const states = normalizeEntityStates(entities);
  const needle = query.trim().toLowerCase();
  return Object.entries(states).map(([id, entity]) => ({
    ...entity, id, entity_id: id,
    name: entity?.attributes?.friendly_name ?? entity?.name ?? id,
  })).filter(entity => {
    const meta = metadata[entity.id] ?? {};
    return [entity.id, entity.name, meta.area_name, meta.device_name, entity.area_name, entity.device_name]
      .some(value => String(value ?? '').toLowerCase().includes(needle));
  }).sort((a, b) => a.id.localeCompare(b.id)).slice(0, 60);
}

export function createEntityPicker(input, { getEntities, onSelect, provider, onInspect } = {}) {
  ensureBindingStyles(input.ownerDocument);
  const wrapper = document.createElement('div');
  wrapper.className = 'entity-picker ha-binding-ui';
  input.parentNode.insertBefore(wrapper, input);
  wrapper.append(input);
  input.removeAttribute('list');
  input.setAttribute('autocomplete', 'off');
  input.setAttribute('role', 'combobox');
  input.setAttribute('aria-expanded', 'false');

  const clearBtn = document.createElement('button');
  clearBtn.type = 'button';
  clearBtn.className = 'entity-picker-clear';
  clearBtn.setAttribute('aria-label', 'Clear entity');
  clearBtn.textContent = 'Clear';
  wrapper.append(clearBtn);
  const list = document.createElement('ul');
  list.className = 'entity-picker-list';
  list.setAttribute('role', 'listbox');
  list.id = `entity-list-${createUuid()}`;
  input.setAttribute('aria-controls', list.id);
  list.hidden = true;
  wrapper.append(list);
  const preview = document.createElement('section');
  preview.className = 'entity-candidate';
  preview.setAttribute('aria-label', 'Inspect entity before adding');
  preview.hidden = true;
  const title = document.createElement('strong');
  const details = document.createElement('pre');
  const status = document.createElement('p');
  status.setAttribute('role', 'status');
  const add = document.createElement('button');
  add.type = 'button';
  add.textContent = 'Add association';
  preview.append(title, details, status, add);
  wrapper.append(preview);

  let isOpen = false;
  let activeIndex = -1;
  let filtered = [];
  let entities = {};
  let candidate = null;
  let metadata = {};
  let generation = 0;
  let disposed = false;
  const source = createEntitySource({
    provider, getEntities,
    onChange(states) {
      entities = states;
      if (isOpen) renderList();
      renderCandidate();
    },
    onError(message) {
      status.textContent = `Entity provider: ${message}`;
      preview.hidden = false;
      if (!candidate) {
        title.textContent = 'Entity catalog unavailable';
        details.textContent = 'Enter a valid entity ID to inspect it offline.';
        add.disabled = true;
      }
    },
  });

  function syncClear() { clearBtn.hidden = !input.value || input.disabled; }
  function close() {
    isOpen = false;
    activeIndex = -1;
    list.hidden = true;
    input.setAttribute('aria-expanded', 'false');
    input.removeAttribute('aria-activedescendant');
  }
  function renderCandidate() {
    if (!candidate) return;
    const entity = entities[candidate] ?? null;
    const info = describeEntity(entity, candidate);
    const meta = metadata[candidate] ?? {};
    title.textContent = info.name;
    details.textContent = [
      candidate, `${info.displayState} (${info.availability})`,
      meta.area_name && `Area: ${meta.area_name}`,
      meta.device_name && `Device: ${meta.device_name}`,
      `Controls: ${getEntityControls(entity, candidate).map(control => control.label).join(', ') || 'Read only / native More Info'}`,
      info.lastUpdated && `Updated: ${info.lastUpdated}`,
      info.lastChanged && `Changed: ${info.lastChanged}`,
      JSON.stringify(info.attributes, (key, value) => typeof value === 'number' ? formatNumericValue(value) : value, 2),
    ].filter(Boolean).join('\n');
    add.disabled = input.disabled;
  }
  function renderList() {
    filtered = filterEntityCandidates(entities, input.value, metadata);
    list.replaceChildren();
    if (!filtered.length) {
      const empty = document.createElement('li');
      empty.textContent = 'No matching entities. You may inspect a valid entity ID while offline.';
      list.append(empty);
    }
    if (activeIndex >= filtered.length) activeIndex = filtered.length - 1;
    filtered.forEach((item, index) => {
      const li = document.createElement('li');
      li.id = `${list.id}-${index}`;
      li.className = 'entity-picker-option';
      li.setAttribute('role', 'option');
      li.setAttribute('aria-selected', String(index === activeIndex));
      const button = document.createElement('button');
      button.type = 'button';
      const state = item.state == null ? 'unresolved' : describeEntity(item, item.id).displayState;
      button.textContent = `Inspect ${item.name} (${item.id}) - ${state}`;
      button.addEventListener('pointerdown', event => event.preventDefault());
      button.addEventListener('click', () => inspect(item.id));
      li.append(button);
      list.append(li);
    });
    if (activeIndex >= 0) input.setAttribute('aria-activedescendant', `${list.id}-${activeIndex}`);
    else input.removeAttribute('aria-activedescendant');
  }
  async function load() {
    await source.refresh();
  }
  function open() {
    if (input.disabled) return;
    const wasOpen = isOpen;
    isOpen = true;
    input.setAttribute('aria-expanded', 'true');
    renderList();
    list.hidden = false;
    if (!wasOpen) void load();
  }
  async function inspect(entityId) {
    const version = ++generation;
    status.textContent = '';
    preview.hidden = false;
    if (!ENTITY_ID_PATTERN.test(entityId)) {
      void source.subscribe([]);
      candidate = null;
      title.textContent = 'Invalid entity ID';
      details.textContent = 'Use domain.object_id, for example light.kitchen.';
      add.disabled = true;
      return;
    }
    candidate = entityId;
    input.value = entityId;
    syncClear();
    close();
    renderCandidate();
    onInspect?.(entityId);
    const stillCurrent = () => !disposed && generation === version;
    if (provider?.getEntityMetadata) {
      void Promise.resolve().then(() => provider.getEntityMetadata(entityId)).then(value => {
        if (stillCurrent()) { metadata[entityId] = value ?? {}; renderCandidate(); }
      }, error => {
        if (stillCurrent()) status.textContent = `Metadata unavailable: ${error.message}`;
      });
    }
    await source.subscribe([entityId]);
  }
  const onFocus = () => open();
  const onClick = () => { if (!isOpen) open(); };
  const onInput = () => {
    candidate = null;
    generation++;
    void source.subscribe([]);
    preview.hidden = true;
    syncClear();
    open();
  };
  const onKey = event => {
    if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
      event.preventDefault();
      if (!isOpen) open();
      if (filtered.length) {
        activeIndex = (activeIndex + (event.key === 'ArrowDown' ? 1 : -1) + filtered.length) % filtered.length;
        renderList();
      }
    } else if (event.key === 'Enter') {
      event.preventDefault();
      const typedId = input.value.trim();
      void inspect(filtered[activeIndex]?.id ?? (ENTITY_ID_PATTERN.test(typedId) ? typedId : filtered[0]?.id ?? typedId));
    } else if (event.key === 'Escape') {
      event.stopPropagation();
      close();
    }
  };
  input.addEventListener('focus', onFocus);
  input.addEventListener('click', onClick);
  input.addEventListener('input', onInput);
  input.addEventListener('keydown', onKey);
  add.addEventListener('click', () => {
    if (!candidate || add.disabled) return;
    onSelect?.(candidate);
    preview.hidden = true;
    generation++;
    void source.subscribe([]);
  });
  clearBtn.addEventListener('click', () => {
    candidate = null;
    generation++;
    void source.subscribe([]);
    input.value = '';
    preview.hidden = true;
    syncClear();
    close();
    onSelect?.('');
  });
  syncClear();
  return {
    refresh() {
      syncClear();
      if (isOpen) return load();
      renderCandidate();
    },
    close,
    reset() {
      candidate = null;
      generation++;
      void source.subscribe([]);
      input.value = '';
      preview.hidden = true;
      syncClear();
      close();
    },
    dispose() {
      disposed = true;
      generation++;
      void source.dispose();
      input.removeEventListener('focus', onFocus);
      input.removeEventListener('click', onClick);
      input.removeEventListener('input', onInput);
      input.removeEventListener('keydown', onKey);
      input.removeAttribute('aria-controls');
      input.removeAttribute('aria-activedescendant');
      input.removeAttribute('role');
      input.removeAttribute('aria-expanded');
      wrapper.replaceWith(input);
    },
    inspect,
  };
}
