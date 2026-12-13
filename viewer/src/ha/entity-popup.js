import { formatEntityDetails } from './ha-bindings.js';
import { getTargetBindings, resolveTarget } from './binding-engine.js';
import { describeEntity, getEntityControls, createServiceCall, commandMatchesState, normalizeEntityStates } from './domain-adapters.js';
import { element, ensureBindingStyles, createEntitySource } from './binding-ui.js';
import { createEntityTimeseriesHistory, renderEntityTimeseries } from './entity-timeseries.js';

export function createCommandTracker({ callService, onStatus = () => {}, timeoutMs = 10000 } = {}) {
  const commands = new Map();
  const statuses = new Map();
  function publish(entityId, status, message = '') {
    const value = { status, message, pending: commands.has(entityId) };
    statuses.set(entityId, value);
    onStatus(entityId, value);
  }
  function finish(entityId, command, status, message) {
    if (commands.get(entityId) !== command) return;
    clearTimeout(command.timer);
    commands.delete(entityId);
    publish(entityId, status, message);
    command.resolve({ status, message });
  }
  function execute(entity, controlId, value, entityId = entity?.entity_id) {
    if (commands.has(entityId)) return Promise.reject(new Error('A command is already pending for this entity'));
    let call;
    try { call = createServiceCall(entity, controlId, value, entityId); }
    catch (error) { publish(entityId, 'error', error.message); return Promise.reject(error); }
    const control = getEntityControls(entity, entityId).find(item => item.id === controlId);
    return new Promise(resolve => {
      const command = { call, control, resolve, timer: null, acknowledged: false, matched: false };
      commands.set(entityId, command);
      publish(entityId, 'pending', 'Sending command...');
      command.timer = setTimeout(() => finish(entityId, command, 'timeout',
        command.acknowledged ? 'Command acknowledged, but state was not confirmed.' : 'Service response timed out.'), timeoutMs);
      Promise.resolve().then(() => {
        if (commands.get(entityId) === command) return callService(call);
      }).then(() => {
        if (commands.get(entityId) !== command) return;
        command.acknowledged = true;
        if (command.matched) finish(entityId, command, 'confirmed', 'State confirmed.');
        else if (!control.expected && !control.expectedAttribute) finish(entityId, command, 'acknowledged', 'Command acknowledged; this action has no confirmable state.');
        else publish(entityId, 'acknowledged', 'Acknowledged; waiting for state confirmation.');
      }, error => finish(entityId, command, 'error', error.message ?? String(error)));
    });
  }
  function updateStates(updates) {
    const states = normalizeEntityStates(updates);
    for (const [entityId, command] of commands) {
      if (Object.hasOwn(states, entityId) && commandMatchesState(states[entityId], command.control, command.call)) {
        command.matched = true;
        if (command.acknowledged) finish(entityId, command, 'confirmed', 'State confirmed.');
      }
    }
  }
  return {
    execute, updateStates,
    getStatus: entityId => statuses.get(entityId) ?? { status: 'idle', message: '', pending: false },
    dispose() {
      for (const [entityId, command] of [...commands]) finish(entityId, command, 'cancelled', 'Details closed; command confirmation stopped.');
    },
  };
}

export function createEntityPopup(container, options = {}) {
  const { provider, getProject, onCallService, timeoutMs } = options;
  ensureBindingStyles();
  const popup = element('div', null, 'entity-popup ha-binding-ui');
  popup.setAttribute('role', 'dialog');
  popup.setAttribute('aria-label', 'Object entity details');
  popup.hidden = true;
  const popupHost = container.closest?.('main') ?? container;
  popupHost.append(popup);
  let current = null;
  let states = {};
  let selectedId = null;
  let returnFocus = null;
  let bindingNodes = new Map();
  let controls = [];
  let controlsKey = '';
  let controlArea;
  let detailArea;
  let timeseriesArea;
  let statusArea;
  let selectedTitle;
  let moreInfo;
  let nativeStatus;
  let liveError = '';
  let disposed = false;
  let generation = 0;
  let sourceGeneration = 0;
  const history = createEntityTimeseriesHistory({ now: options.now });
  let liveStates = {};
  let source = null;
  function collectHistory(updates, snapshot = false) {
    const bindings = getProject ? getProject()?.bindings ?? [] : current?.bindings ?? [];
    const ids = [...new Set(bindings.filter(binding => binding.roles?.includes('timeseries')).map(binding => binding.entityId))];
    history.retain(ids);
    for (const id of ids) if (snapshot || Object.hasOwn(updates, id)) history.observe(id, updates[id]);
  }
  function createSource() {
    const version = sourceGeneration;
    return createEntitySource({
      provider,
      onChange(next, updates) {
        if (!current || sourceGeneration !== version) return;
        states = { ...next };
        liveStates = { ...liveStates, ...next };
        collectHistory(updates ?? next);
        if (liveError) {
          liveError = '';
          nativeStatus.textContent = '';
        }
        if (updates) tracker.updateStates(updates);
        updateRows();
      },
      onError(message) {
        if (current && sourceGeneration === version) {
          liveError = `Live state unavailable: ${message}`;
          nativeStatus.textContent = liveError;
        }
      },
    });
  }
  const allowed = () => typeof options.canControl === 'function'
    ? options.canControl(current?.target) : options.canControl ?? current?.allowCommands ?? options.allowCommands ?? Boolean(onCallService);
  const service = provider?.callService ? call => provider.callService(call)
    : onCallService ? call => onCallService(call.domain, call.service, call.serviceData) : null;
  const tracker = createCommandTracker({ timeoutMs, callService: call => {
    if (!allowed()) throw new Error('Device commands are disabled in this view');
    if (!service) throw new Error('No Home Assistant service provider is connected');
    return service(call);
  }, onStatus(entityId, status) {
    options.onCommandStatus?.({ entityId, bindingId: current?.bindings.find(binding => binding.entityId === entityId)?.id, ...status });
    if (current && entityId === selectedId) updateDetails();
  } });
  const confirm = options.confirmControl ?? (message => window.confirm(message));
  function entityFor(id) { return states[id]; }
  function positionPopup() {
    if (popup.hidden || !Number.isFinite(current?.clientX) || !Number.isFinite(current?.clientY)) return;
    const rect = popupHost.getBoundingClientRect();
    popup.style.maxHeight = `${Math.max(0, rect.height - 24)}px`;
    const size = popup.getBoundingClientRect();
    popup.style.left = `${Math.max(12, Math.min(current.clientX - rect.left + 12, rect.width - size.width - 12))}px`;
    popup.style.top = `${Math.max(12, Math.min(current.clientY - rect.top - 24, rect.height - size.height - 12))}px`;
  }
  function updateDetails() {
    if (!current || !selectedId) return;
    const binding = current.bindings.find(item => item.entityId === selectedId);
    const entity = entityFor(selectedId);
    const details = formatEntityDetails(entity, binding?.label, selectedId);
    const description = describeEntity(entity, selectedId);
    selectedTitle.textContent = `${details.friendlyName} - ${description.displayState} (${description.availability})`;
    detailArea.replaceChildren();
    detailArea.append(element('dt', 'State'), element('dd', description.displayState));
    detailArea.append(element('dt', 'Entity'), element('dd', selectedId));
    for (const [key, value] of details.rows) detailArea.append(element('dt', key), element('dd', value));
    timeseriesArea.hidden = !current.bindings.some(item => item.entityId === selectedId && item.roles?.includes('timeseries'));
    if (!timeseriesArea.hidden) renderEntityTimeseries(timeseriesArea, { entityId: selectedId, entity, history });
    else timeseriesArea.replaceChildren();
    const status = tracker.getStatus(selectedId);
    statusArea.textContent = status.message;
    statusArea.className = ['error', 'timeout'].includes(status.status) ? 'binding-status binding-error' : 'binding-status';
    statusArea.dataset.status = status.status;
    const nextControls = getEntityControls(entity, selectedId);
    const key = JSON.stringify(nextControls.map(({ value, disabled, reason, ...definition }) => definition));
    if (key !== controlsKey) {
      controlsKey = key;
      controls = [];
      controlArea.replaceChildren();
      for (const control of nextControls) {
        const row = element('div', null, 'entity-control');
        let input = null;
        if (control.type !== 'button') {
          const label = element('label', control.label);
          input = element(control.type === 'select' ? 'select' : 'input');
          input.setAttribute('aria-label', control.label);
          if (control.type === 'select') {
            for (const option of control.options) {
              const node = element('option', option);
              node.value = option;
              input.append(node);
            }
          } else {
            input.type = control.type === 'color' ? 'color' : 'number';
            if (control.type === 'range') {
              input.min = control.min;
              input.max = control.max;
              input.step = control.step;
            }
          }
          row.append(label, input);
        }
        const button = element('button', control.type === 'button' ? control.label : 'Apply');
        button.addEventListener('click', async () => {
          const entityId = selectedId;
          const version = generation;
          nativeStatus.textContent = '';
          if (!allowed() || !binding?.roles.includes('control')) {
            nativeStatus.textContent = 'Device commands are disabled in this view or association.';
            return;
          }
          if (control.highImpact
            && !await confirm(`Run "${control.label}" for ${entityId}? This may operate devices.`)) return;
          if (!current || generation !== version || selectedId !== entityId) return;
          try { await tracker.execute(entityFor(entityId), control.id, input?.value, entityId); }
          catch (failure) {
            if (current && generation === version && selectedId === entityId) nativeStatus.textContent = failure.message;
          }
        });
        row.append(button);
        controlArea.append(row);
        controls.push({ id: control.id, input, button });
      }
      if (!nextControls.length) controlArea.append(element('p', 'Read-only summary. Additional controls may be available in native More Info.'));
    }
    const pending = status.pending;
    for (const nodes of controls) {
      const control = nextControls.find(item => item.id === nodes.id);
      const disabled = control.disabled || pending || !allowed() || !binding?.roles.includes('control') || !service;
      nodes.button.disabled = disabled;
      nodes.button.title = control.reason || (!allowed() ? 'Commands disabled in this view' : '');
      if (nodes.input) {
        nodes.input.disabled = disabled;
        // Do not overwrite edits while a control has focus during a live update.
        if (document.activeElement !== nodes.input) {
          nodes.input.value = control.type === 'color' ? Array.isArray(control.value)
            ? `#${control.value.map(channel => Math.max(0, Math.min(255, channel)).toString(16).padStart(2, '0')).join('')}` : '#ffffff'
            : control.value ?? '';
        }
      }
    }
    const nativeAvailable = Boolean(provider?.openMoreInfo) && provider.capabilities?.moreInfo !== false;
    moreInfo.hidden = !nativeAvailable;
    moreInfo.disabled = !selectedId || !nativeAvailable;
    moreInfo.textContent = allowed() ? 'More Info in Home Assistant' : 'Open native live controls (explicit)';
    controlArea.hidden = !allowed() || !binding?.roles.includes('control');
    positionPopup();
  }
  function updateRows() {
    for (const binding of current?.bindings ?? []) {
      const node = bindingNodes.get(binding.id);
      if (!node) continue;
      const details = describeEntity(entityFor(binding.entityId), binding.entityId);
      node.textContent = `${binding.label || details.name} - ${details.displayState} (${details.availability})`;
      node.setAttribute('aria-pressed', String(binding.entityId === selectedId));
    }
    updateDetails();
  }
  function render() {
    popup.replaceChildren();
    bindingNodes = new Map();
    controlsKey = '';
    const head = element('div', null, 'entity-popup-head');
    const close = element('button', 'Close');
    close.setAttribute('aria-label', 'Close entity details');
    close.addEventListener('click', hide);
    const object = current.target && getProject ? resolveTarget(getProject(), current.target) : null;
    head.append(element('strong', current.title ?? current.fallbackName ?? object?.name ?? 'Object details'), close);
    popup.append(head);
    for (const binding of current.bindings) {
      const button = element('button', '', 'binding-row');
      button.addEventListener('click', () => { selectedId = binding.entityId; controlsKey = ''; generation++; updateRows(); });
      bindingNodes.set(binding.id, button);
      popup.append(button);
    }
    selectedTitle = element('h4');
    detailArea = element('dl', null, 'entity-attrs');
    timeseriesArea = element('section');
    timeseriesArea.hidden = true;
    controlArea = element('div');
    statusArea = element('div', '', 'binding-status');
    statusArea.setAttribute('role', 'status');
    nativeStatus = element('div', '', 'binding-warning');
    nativeStatus.setAttribute('role', 'alert');
    moreInfo = element('button', 'More Info in Home Assistant');
    moreInfo.disabled = !selectedId || !provider?.openMoreInfo || provider.capabilities?.moreInfo === false;
    moreInfo.addEventListener('click', async () => {
      const entityId = selectedId;
      const version = generation;
      if (!allowed() && !await confirm('Native More Info can operate live devices even while editing. Open it explicitly?')) return;
      if (!current || generation !== version || selectedId !== entityId) return;
      try {
        await provider.openMoreInfo(entityId);
        if (current && generation === version && selectedId === entityId) nativeStatus.textContent = '';
      } catch (failure) {
        if (current && generation === version && selectedId === entityId) nativeStatus.textContent = `Native More Info unavailable: ${failure.message}`;
      }
    });
    popup.append(selectedTitle, detailArea, timeseriesArea, controlArea, statusArea, moreInfo, nativeStatus);
    if (!current.bindings.length) selectedTitle.textContent = 'No entity associations for this object.';
    if (!current.bindings.length) moreInfo.disabled = true;
    updateRows();
    popup.hidden = false;
  }
  function show(data) {
    if (disposed) throw new Error('Entity popup has been disposed');
    hide(false);
    returnFocus = document.activeElement;
    const bindings = data.bindings ?? (data.target && getProject ? getTargetBindings(getProject(), data.target)
      : data.entityId ? [{ id: `legacy:${data.entityId}`, entityId: data.entityId, label: data.fallbackName, roles: ['status', 'control'], primary: true }] : []);
    current = { ...data, bindings };
    liveError = '';
    states = { ...liveStates, ...normalizeEntityStates(data.entityStates ?? {}) };
    if (data.entityId && data.entityState) states[data.entityId] = data.entityState;
    selectedId = (bindings.find(binding => binding.id === data.bindingId)
      ?? bindings.find(binding => binding.primary) ?? bindings[0])?.entityId ?? null;
    collectHistory(states);
    render();
    const ids = [...new Set(bindings.map(binding => binding.entityId))];
    source = createSource();
    source.update(states);
    void source.subscribe(ids);
    if (provider) void source.refresh();
    positionPopup();
    popup.querySelector('button')?.focus();
  }
  function updateStates(entityStates = {}) {
    if (disposed) return;
    const updates = entityStates == null ? Object.fromEntries(Object.keys(liveStates).map(id => [id, null]))
      : normalizeEntityStates(entityStates);
    liveStates = { ...updates };
    collectHistory(updates, true);
    if (current) source.update(updates);
  }
  function showObject({ project, target, states = {}, clientX, clientY }) {
    if (!project) throw new Error('Object details require the current project document');
    const object = resolveTarget(project, target);
    if (!object) throw new Error('The selected object does not exist in the current project');
    show({
      target, bindings: getTargetBindings(project, target), entityStates: states,
      title: object.name || object.label || `${target.kind} ${target.objectId}`,
      clientX, clientY,
    });
  }
  function hide(restoreFocus = true) {
    generation++;
    sourceGeneration++;
    if (source) void source.dispose();
    source = null;
    current = null;
    tracker.dispose();
    selectedId = null;
    popup.hidden = true;
    if (restoreFocus && returnFocus?.isConnected) returnFocus.focus();
    returnFocus = null;
  }
  const onKey = event => { if (event.key === 'Escape' && current) { event.stopPropagation(); hide(); } };
  document.addEventListener('keydown', onKey);
  return {
    get open() { return Boolean(current); },
    get entityId() { return selectedId; },
    show, showObject, updateStates, hide,
    dispose() { hide(); disposed = true; history.clear(); liveStates = {}; document.removeEventListener('keydown', onKey); popup.remove(); },
  };
}
