import { Box3, Vector3 } from 'three';
import { describeEntity } from './domain-adapters.js';

const SVG_NS = 'http://www.w3.org/2000/svg';
const LABEL_STYLES = `
.entity-labels-overlay { position: absolute; inset: 0; pointer-events: none; z-index: 1; overflow: hidden; }
.entity-labels-overlay svg { position: absolute; inset: 0; width: 100%; height: 100%; overflow: hidden; }
.entity-label-stem { stroke: #8a928c; stroke-width: 1.5; }
.entity-label-dot { fill: #8a928c; stroke: #fffcef; stroke-width: 1.5; }
.entity-label { position: absolute; transform: translate(-50%, -50%); pointer-events: auto; margin: 0;
  border: 1px solid #858e87; border-radius: 12px; padding: 4px 9px; max-width: min(220px, calc(100% - 16px));
  background: #eef0edf5; color: #59635c; box-shadow: 0 1px 4px #0003; font: 600 12px/1.3 system-ui,sans-serif;
  overflow: hidden; text-overflow: ellipsis; white-space: nowrap; cursor: pointer; touch-action: none; user-select: none; }
.entity-label::before { content: ''; display: inline-block; width: 6px; height: 6px; margin-right: 6px; border: 1px solid currentColor; border-radius: 50%; background: currentColor; vertical-align: 1px; }
.entity-label[data-activity="active"] { background: #e2f5e5f5; color: #18552b; border-color: #287c42; box-shadow: 0 0 0 2px #3aab4926, 0 1px 4px #0003; }
.entity-labels-overlay g[data-activity="active"] .entity-label-stem { stroke: #287c42; }
.entity-labels-overlay g[data-activity="active"] .entity-label-dot { fill: #287c42; }
.entity-label[data-activity="available"] { background: #eaf5f3f5; color: #173d45; border-color: #284f58; }
.entity-label[data-activity="unavailable"] { background: #f4f0e5f5; color: #756447; border-color: #9d8b63; border-style: dashed; }
.entity-label[data-activity="unavailable"]::before { background: transparent; }
.entity-label:hover, .entity-label:focus-visible { background: #fffcef; outline: 2px solid #284f58; outline-offset: 2px; }
.entity-label[data-movable="true"] { cursor: grab; }
.entity-label.dragging { cursor: grabbing; }
.entity-label[hidden], .entity-labels-overlay[hidden] { display: none; }
:root[data-theme] .entity-label { background: var(--paper, #eef0ed); color: var(--muted, #59635c); border-color: var(--rule, #858e87); }
:root[data-theme] .entity-label[data-activity="active"] { background: var(--selected, #e2f5e5); color: var(--selected-ink, #18552b); border-color: var(--selected, #287c42); }
:root[data-theme] .entity-label[data-activity="available"] { background: var(--control, #eaf5f3); color: var(--ink, #173d45); border-color: var(--rule, #284f58); }
:root[data-theme] .entity-label[data-activity="unavailable"] { background: var(--paper, #f4f0e5); color: var(--muted, #756447); border-color: var(--rule, #9d8b63); }
:root[data-theme] .entity-label:hover, :root[data-theme] .entity-label:focus-visible { background: var(--hover, #fffcef); color: var(--ink, #173d45); }
:root[data-theme] .entity-labels-overlay g[data-activity="active"] .entity-label-stem { stroke: var(--selected, #287c42); }
:root[data-theme] .entity-labels-overlay g[data-activity="active"] .entity-label-dot { fill: var(--selected, #287c42); }
`;

export function entityLabelPosition(anchor, offset, viewport, size) {
  const [width, height] = viewport;
  const halfWidth = Math.min(size[0] / 2 + 8, width / 2);
  const halfHeight = Math.min(size[1] / 2 + 8, height / 2);
  return [
    Math.max(halfWidth, Math.min(width - halfWidth, anchor[0] + offset[0])),
    Math.max(halfHeight, Math.min(height - halfHeight, anchor[1] + offset[1])),
  ];
}

export function createEntityLabels({
  container, model, camera, getProject, canMove = () => false,
  getStates = () => ({}), isConnected = () => true,
  onMove, onInspect, onRender, onError,
}) {
  const doc = container.ownerDocument;
  const root = doc.createElement('div');
  root.className = 'entity-labels-overlay';
  root.setAttribute('role', 'group');
  root.setAttribute('aria-label', 'Entity labels');
  const style = doc.createElement('style');
  style.textContent = LABEL_STYLES;
  const stems = doc.createElementNS(SVG_NS, 'svg');
  stems.setAttribute('aria-hidden', 'true');
  root.append(style, stems);
  container.append(root);
  const views = new Map();
  const bounds = new Box3(), point = new Vector3();
  let visible = true, drag = null, disposed = false;

  function inspect(view, event) {
    onInspect?.({
      target: view.binding.target, bindingId: view.binding.id, entityId: view.binding.entityId,
      clientX: event.clientX || view.button.getBoundingClientRect().left,
      clientY: event.clientY || view.button.getBoundingClientRect().bottom,
    });
  }
  function commitMove(view, offset) {
    try { onMove(view.binding.id, offset); }
    catch (error) { onError(error); }
    finally { sync(); onRender?.(); }
  }
  function cancelDrag() {
    if (!drag) return;
    drag.view.button.classList.remove('dragging');
    drag.view.offset = null;
    drag = null;
    update();
    onRender?.();
  }
  function finishDrag(event, cancelled = false) {
    if (!drag || drag.pointerId !== event.pointerId) return;
    const { view, moved } = drag;
    const offset = view.offset;
    drag = null;
    view.button.classList.remove('dragging');
    view.offset = null;
    if (moved) view.suppressClick = true;
    if (!cancelled && moved && canMove()) commitMove(view, offset);
    else { update(); onRender?.(); }
  }
  function makeView(binding) {
    const button = doc.createElement('button');
    button.type = 'button';
    button.className = 'entity-label';
    button.dataset.bindingId = binding.id;
    button.dataset.entityId = binding.entityId;
    const group = doc.createElementNS(SVG_NS, 'g');
    const line = doc.createElementNS(SVG_NS, 'line');
    line.setAttribute('class', 'entity-label-stem');
    const dot = doc.createElementNS(SVG_NS, 'circle');
    dot.setAttribute('class', 'entity-label-dot');
    dot.setAttribute('r', '3');
    group.append(line, dot);
    stems.append(group);
    root.append(button);
    const view = { button, group, line, dot, binding, offset: null, anchor: null, position: null, suppressClick: false };
    button.addEventListener('click', event => {
      event.stopPropagation();
      if (view.suppressClick) { view.suppressClick = false; return; }
      inspect(view, event);
    });
    button.addEventListener('pointerdown', event => {
      event.stopPropagation();
      view.suppressClick = false;
      if (event.button !== 0 || !canMove() || !view.position) return;
      event.preventDefault();
      button.focus();
      if (event.isTrusted) button.setPointerCapture(event.pointerId);
      drag = {
        view, pointerId: event.pointerId, start: [event.clientX, event.clientY], moved: false,
        offset: view.position.map((value, i) => value - view.anchor[i]),
      };
    });
    button.addEventListener('pointermove', event => {
      event.stopPropagation();
      if (!drag || drag.view !== view || drag.pointerId !== event.pointerId) return;
      if (!canMove()) { cancelDrag(); return; }
      const dx = event.clientX - drag.start[0], dy = event.clientY - drag.start[1];
      if (!drag.moved && Math.hypot(dx, dy) < 3) return;
      drag.moved = true;
      button.classList.add('dragging');
      view.offset = [drag.offset[0] + dx, drag.offset[1] + dy];
      update();
      view.offset = view.position.map((value, i) => value - view.anchor[i]);
      onRender?.();
    });
    button.addEventListener('pointerup', event => { event.stopPropagation(); finishDrag(event); });
    button.addEventListener('pointercancel', event => finishDrag(event, true));
    button.addEventListener('lostpointercapture', event => finishDrag(event, true));
    button.addEventListener('keydown', event => {
      event.stopPropagation();
      if (event.key === 'Escape') { event.preventDefault(); cancelDrag(); }
      const direction = { ArrowLeft: [-1, 0], ArrowRight: [1, 0], ArrowUp: [0, -1], ArrowDown: [0, 1] }[event.key];
      if (!direction || !canMove() || !view.position) return;
      event.preventDefault();
      const step = event.shiftKey ? 1 : 10;
      const offset = view.position.map((value, i) => value - view.anchor[i] + direction[i] * step);
      const position = entityLabelPosition(view.anchor, offset, [container.clientWidth, container.clientHeight],
        [view.button.offsetWidth, view.button.offsetHeight]);
      commitMove(view, position.map((value, i) => value - view.anchor[i]));
    });
    for (const type of ['wheel', 'dblclick']) button.addEventListener(type, event => event.stopPropagation());
    return view;
  }
  function sync() {
    if (disposed) return;
    const bindings = (getProject().bindings ?? []).filter(binding =>
      binding.target.kind === 'model' && binding.label?.trim() && model.modelEntriesMap.has(binding.target.objectId));
    const remaining = new Set(bindings.map(binding => binding.id));
    for (const [id, view] of views) if (!remaining.has(id)) {
      if (drag?.view === view) cancelDrag();
      view.button.remove();
      view.group.remove();
      views.delete(id);
    }
    const indices = new Map();
    for (const binding of bindings) {
      const index = indices.get(binding.target.objectId) ?? 0;
      indices.set(binding.target.objectId, index + 1);
      let view = views.get(binding.id);
      if (!view) { view = makeView(binding); views.set(binding.id, view); }
      view.binding = binding;
      view.button.dataset.entityId = binding.entityId;
      view.defaultOffset = [36, -52 - index * 32];
      view.button.textContent = binding.label.trim();
    }
    refreshStates();
    update();
  }
  function refreshStates() {
    if (disposed) return;
    const states = getStates();
    for (const view of views.values()) {
      const details = describeEntity(states[view.binding.entityId], view.binding.entityId);
      const connected = isConnected();
      const available = connected && details.availability === 'available';
      const activity = !available ? 'unavailable'
        : details.active === true ? 'active' : details.active === false ? 'inactive' : 'available';
      const status = !connected ? 'Disconnected' : !available ? details.availability
        : activity === 'active' ? 'Active' : activity === 'inactive' ? 'Inactive' : 'Available';
      view.button.dataset.activity = activity;
      view.group.dataset.activity = activity;
      view.status = `${status} - ${details.displayState}`;
      view.button.setAttribute('aria-description', view.status);
    }
  }
  function update() {
    if (disposed) return;
    const width = container.clientWidth, height = container.clientHeight;
    root.hidden = !visible;
    if (!visible || !width || !height) { cancelDrag(); return; }
    camera.updateMatrixWorld();
    for (const view of views.values()) {
      const object = model.modelEntriesMap.get(view.binding.target.objectId)?.object;
      let shown = Boolean(object);
      for (let parent = object; parent; parent = parent.parent) shown &&= parent.visible;
      if (shown) {
        if (model.getModelLabelAnchor) shown = Boolean(model.getModelLabelAnchor(view.binding.target.objectId, point));
        else {
          bounds.setFromObject(object);
          shown = !bounds.isEmpty();
          bounds.getCenter(point);
          point.y = bounds.max.y;
        }
        point.project(camera);
        shown &&= point.z >= -1 && point.z <= 1 && Math.abs(point.x) <= 1 && Math.abs(point.y) <= 1;
      }
      view.button.hidden = !shown;
      view.group.style.display = shown ? '' : 'none';
      if (!shown) {
        if (drag?.view === view) cancelDrag();
        continue;
      }
      view.anchor = [(point.x + 1) * width / 2, (1 - point.y) * height / 2];
      view.position = entityLabelPosition(view.anchor, view.offset ?? view.binding.labelOffset ?? view.defaultOffset,
        [width, height], [view.button.offsetWidth, view.button.offsetHeight]);
      view.button.style.left = `${view.position[0]}px`;
      view.button.style.top = `${view.position[1]}px`;
      view.button.dataset.movable = String(canMove());
      view.button.title = `${view.binding.entityId} - ${view.status}. Click to inspect${canMove() ? '; drag or use arrow keys to move label' : ''}`;
      view.button.setAttribute('aria-label', `Entity details for ${view.binding.label.trim()}`);
      const [x, y] = view.anchor, [labelX, labelY] = view.position;
      const endX = Math.max(labelX - view.button.offsetWidth / 2, Math.min(labelX + view.button.offsetWidth / 2, x));
      const endY = Math.max(labelY - view.button.offsetHeight / 2, Math.min(labelY + view.button.offsetHeight / 2, y));
      for (const [attribute, value] of Object.entries({ x1: x, y1: y, x2: endX, y2: endY })) view.line.setAttribute(attribute, value);
      view.dot.setAttribute('cx', x);
      view.dot.setAttribute('cy', y);
    }
  }
  return {
    element: root, sync, update, refreshStates,
    setVisible(value) { visible = Boolean(value); update(); },
    dispose() {
      disposed = true;
      drag = null;
      views.clear();
      root.remove();
    },
  };
}
