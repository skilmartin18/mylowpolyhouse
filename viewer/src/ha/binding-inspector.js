import { addBinding, BINDING_ROLES, getTargetBindings, removeBinding, resolveTarget, updateBinding } from './binding-engine.js';
import { describeEntity, getEntityControls } from './domain-adapters.js';
import { element, ensureBindingStyles, createEntitySource } from './binding-ui.js';
import { createEntityPicker } from './entity-picker.js';
import { createUuid } from '../lib/uuid.js';

export function createBindingInspector({ container, getProject, onChange, provider, getTarget }) {
  ensureBindingStyles();
  const root = element('section', null, 'ha-binding-ui binding-inspector');
  root.setAttribute('aria-label', 'Entity associations');
  const error = element('p', '', 'binding-error');
  error.setAttribute('role', 'alert');
  const rows = element('div');
  rows.className = 'binding-rows';
  const context = element('p', '', 'binding-context');
  const hint = element('p', '', 'binding-hint');
  const add = element('div', null, 'binding-add');
  const input = element('input');
  input.placeholder = 'Search entities or enter domain.object_id';
  input.setAttribute('aria-label', 'Search entities to associate');
  const clear = element('button', 'Clear associations');
  clear.className = 'binding-clear';
  const heading = element('div', null, 'binding-inspector-heading');
  heading.append(element('h3', 'Entity associations'), clear);
  add.append(input, element('p', 'Inspect an entity, then choose Add association.', 'binding-hint'));
  root.append(heading, context, error, rows, hint, add);
  container.append(root);
  let states = {};
  let target = null;
  let subscribedIds = '';
  let disposed = false;
  let liveError = false;
  const views = new Map();
  const source = createEntitySource({
    provider,
    onChange(next) {
      states = next;
      if (liveError) { error.textContent = ''; liveError = false; }
      updateStatuses();
    },
    onError(message) {
      liveError = true;
      error.textContent = `Live state unavailable: ${message}`;
      error.hidden = !target;
    },
  });
  const latest = id => (getProject().bindings ?? []).find(binding => binding.id === id);
  function mutate(operation) {
    try {
      error.textContent = '';
      liveError = false;
      onChange(operation(getProject()));
      refresh();
    } catch (failure) { error.textContent = failure.message; }
  }
  const picker = createEntityPicker(input, {
    provider,
    onSelect(entityId) {
      if (!entityId) return;
      mutate(project => addBinding(project, {
        id: `binding-${createUuid()}`, target: { ...target }, entityId,
        label: '', roles: ['status'], primary: getTargetBindings(project, target).length === 0, effects: [],
      }));
    },
  });
  function updateStatuses() {
    for (const [id, view] of views) {
      const binding = latest(id);
      if (!binding) continue;
      const entity = states[binding.entityId];
      const details = describeEntity(entity, binding.entityId);
      view.status.textContent = `${details.displayState} (${details.availability})`;
      view.warning.textContent = details.availability !== 'available'
        ? 'Entity unresolved or unavailable; association is retained.'
        : binding.roles.includes('control') && !getEntityControls(entity, binding.entityId).length
          ? 'No supported inline controls; use native More Info.' : '';
    }
  }
  function makeRow(binding) {
    const row = element('fieldset', null, 'binding-row');
    row.dataset.bindingId = binding.id;
    const legend = element('legend', binding.entityId);
    const status = element('p', '', 'binding-status');
    const warning = element('p', '', 'binding-warning');
    const label = element('label', 'Label');
    const labelInput = element('input');
    labelInput.value = binding.label ?? '';
    labelInput.placeholder = 'Optional name for the entity label';
    labelInput.addEventListener('change', () => mutate(project => updateBinding(project, binding.id, { label: labelInput.value })));
    label.append(labelInput);
    const primary = element('button');
    primary.addEventListener('click', () => mutate(project => updateBinding(project, binding.id, { primary: !latest(binding.id).primary })));
    const roles = element('div', null, 'binding-roles');
    roles.setAttribute('role', 'group');
    roles.setAttribute('aria-label', 'Association roles');
    const roleInputs = new Map();
    for (const role of BINDING_ROLES) {
      const roleLabel = element('label');
      const checkbox = element('input');
      checkbox.type = 'checkbox';
      checkbox.addEventListener('change', () => mutate(project => {
        const current = latest(binding.id);
        const nextRoles = checkbox.checked ? [...new Set([...current.roles, role])] : current.roles.filter(item => item !== role);
        return updateBinding(project, binding.id, { roles: nextRoles });
      }));
      roleInputs.set(role, checkbox);
      roleLabel.append(checkbox, document.createTextNode(role === 'timeseries' ? 'Time series' : role));
      roles.append(roleLabel);
    }
    const actions = element('div', null, 'binding-actions');
    const resetLabel = element('button', 'Reset label position');
    resetLabel.hidden = binding.target.kind !== 'model';
    resetLabel.addEventListener('click', () => mutate(project => {
      const { labelOffset, ...binding } = latest(row.dataset.bindingId);
      return { ...project, bindings: project.bindings.map(item => item.id === binding.id ? binding : item) };
    }));
    const remove = element('button', 'Remove association');
    remove.addEventListener('click', () => mutate(project => removeBinding(project, binding.id)));
    const moves = [-1, 1].map(delta => {
      const button = element('button', delta < 0 ? 'Move up' : 'Move down');
      button.addEventListener('click', () => mutate(project => {
        const siblings = getTargetBindings(project, target);
        const index = siblings.findIndex(item => item.id === binding.id);
        const other = siblings[index + delta];
        if (!other) throw new Error('Association cannot move further');
        const bindings = [...project.bindings];
        const a = bindings.findIndex(item => item.id === binding.id);
        const b = bindings.findIndex(item => item.id === other.id);
        [bindings[a], bindings[b]] = [bindings[b], bindings[a]];
        return { ...project, bindings };
      }));
      return button;
    });
    actions.append(primary, remove, ...moves, resetLabel);
    row.append(legend, status, warning, label, roles, actions);
    return { row, legend, status, warning, labelInput, primary, roleInputs, moves };
  }
  function refresh() {
    if (disposed) return;
    const nextTarget = getTarget();
    const changed = JSON.stringify(target) !== JSON.stringify(nextTarget);
    target = nextTarget ? { ...nextTarget } : null;
    const valid = target && resolveTarget(getProject(), target);
    input.disabled = !valid;
    const bindings = valid ? getTargetBindings(getProject(), target) : [];
    context.textContent = valid
      ? `${valid.name || valid.label || target.objectId} · ${target.kind}`
      : 'Select an object to link it to Home Assistant.';
    hint.textContent = valid
      ? !bindings.length ? 'No entities associated yet.'
        : 'Give a model association a Label to show a clickable entity lollipop. Drag it in Edit mode, or use arrow keys (Shift for fine movement). Visual adds a gentle pulse and a light beneath active models. Motion pauses in Edit mode and respects reduced-motion preferences. Time series charts numeric readings in the model details.'
      : '';
    hint.hidden = !hint.textContent;
    add.hidden = !valid;
    error.hidden = !valid;
    clear.disabled = !bindings.length;
    clear.hidden = !bindings.length;
    if (changed) {
      picker.reset();
      states = {};
      views.clear();
      rows.replaceChildren();
    }
    for (const [id, view] of views) {
      if (!bindings.some(binding => binding.id === id)) { view.row.remove(); views.delete(id); }
    }
    bindings.forEach((binding, index) => {
      let view = views.get(binding.id);
      if (!view) { view = makeRow(binding); views.set(binding.id, view); }
      if (rows.children[index] !== view.row) rows.insertBefore(view.row, rows.children[index] ?? null);
      view.legend.textContent = binding.entityId;
      if (document.activeElement !== view.labelInput) view.labelInput.value = binding.label ?? '';
      view.primary.textContent = binding.primary ? 'Primary' : 'Make primary';
      view.primary.setAttribute('aria-pressed', String(binding.primary));
      view.moves[0].disabled = index === 0;
      view.moves[1].disabled = index === bindings.length - 1;
      for (const [role, checkbox] of view.roleInputs) checkbox.checked = binding.roles.includes(role);
    });
    updateStatuses();
    const ids = [...new Set(bindings.map(binding => binding.entityId))].sort();
    const signature = JSON.stringify(ids);
    if (signature !== subscribedIds) { subscribedIds = signature; void source.subscribe(ids); }
    picker.refresh();
  }
  clear.addEventListener('click', () => mutate(project => ({
    ...project, bindings: project.bindings.filter(binding => !getTargetBindings(project, target).includes(binding)),
  })));
  refresh();
  void source.refresh();
  return {
    refresh,
    dispose() {
      disposed = true;
      void source.dispose();
      picker.dispose();
      root.remove();
    },
  };
}
