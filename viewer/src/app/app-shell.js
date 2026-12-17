import { isolateDialog } from '../lib/widget-utils.js';

export function commandPolicy({ mode, allowControl = false, connected = false }) {
  return mode === 'published' && allowControl && connected;
}

function projectDialog({ title, message, acceptLabel, inputLabel, inputType = 'password', value = '', min, step }) {
  return new Promise(resolve => {
    const dialog = document.createElement('dialog');
    isolateDialog(dialog);
    dialog.className = 'project-dialog';
    const form = document.createElement('form');
    const heading = document.createElement('h2');
    heading.id = 'project-dialog-title';
    heading.textContent = title;
    dialog.setAttribute('aria-labelledby', heading.id);
    const explanation = document.createElement('p');
    explanation.textContent = message;
    form.append(heading, explanation);
    let input;
    if (inputLabel) {
      const label = document.createElement('label');
      label.textContent = inputLabel;
      input = document.createElement('input');
      input.type = inputType;
      input.autocomplete = 'off';
      input.spellcheck = false;
      input.value = value;
      if (inputType === 'number') {
        input.required = true;
        input.min = String(min);
        input.step = String(step);
      }
      label.append(input);
      form.append(label);
    }
    const actions = document.createElement('div');
    actions.className = 'project-actions';
    const cancel = document.createElement('button');
    cancel.type = 'button';
    cancel.textContent = 'Cancel';
    cancel.addEventListener('click', () => dialog.close('cancel'));
    const accept = document.createElement('button');
    accept.type = 'submit';
    accept.textContent = acceptLabel;
    actions.append(cancel, accept);
    form.append(actions);
    form.addEventListener('submit', event => {
      event.preventDefault();
      dialog.close('accept');
    });
    dialog.addEventListener('close', () => {
      const value = dialog.returnValue === 'accept' ? input?.value ?? true : null;
      if (input) input.value = '';
      dialog.remove();
      resolve(value);
    }, { once: true });
    dialog.append(form);
    document.body.append(dialog);
    dialog.showModal();
    (input ?? cancel).focus();
  });
}

export function requestHaProxyToken() {
  return projectDialog({
    title: 'Home Assistant proxy access',
    message: 'Optional: enter the server HA_PROXY_TOKEN for hosted Home Assistant data and device access. Editing does not require a token. This credential stays in memory for this page only.',
    inputLabel: 'Home Assistant proxy token',
    acceptLabel: 'Connect Home Assistant proxy',
  });
}

export async function confirmProjectAction(message, acceptLabel = 'Continue') {
  return await projectDialog({ title: acceptLabel, message, acceptLabel }) !== null;
}

export function requestCalibrationDistance(measured) {
  return projectDialog({
    title: 'Calibrate reference image',
    message: `The selected points measure ${measured.toFixed(1)} m in the scene. Enter the actual distance between them.`,
    inputLabel: 'Actual distance (m)',
    inputType: 'number',
    value: measured.toFixed(2),
    min: 0.01,
    step: 'any',
    acceptLabel: 'Apply calibration',
  });
}

export async function resolveEditSession(store, action) {
  if (!['publish', 'discard'].includes(action)) throw new Error('Editing must finish by publishing or discarding changes.');
  const state = await store[action]();
  return state.publishedRevision > 0
    ? store.load(state.document.projectId, { published: true }) : state;
}

export function createSettingsWindow(dialog) {
  let opener;
  const close = dialog.querySelector('[data-close-settings]');
  isolateDialog(dialog);
  close.addEventListener('click', () => dialog.close());
  dialog.addEventListener('close', () => opener?.focus());
  return {
    open() {
      if (dialog.open) return;
      opener = document.activeElement;
      dialog.showModal();
      close.focus();
    },
    close() { if (dialog.open) dialog.close(); },
  };
}

export function createAppShell({ embedded = false, onEdit, onRefresh, onSettings, onPublish, onDiscard, onHaAuthorize, onRecover, onCopy, onControls, onPanelsChange }) {
  document.body.classList.toggle('embedded-app', embedded);
  document.body.classList.toggle('panels-hidden', false);
  let panelsHidden = false;
  const bar = document.createElement('section');
  bar.className = 'project-bar';
  bar.setAttribute('aria-label', 'Project and publication');
  const name = document.createElement('strong');
  name.textContent = 'mylowpolyhouse';
  const status = document.createElement('output');
  status.setAttribute('aria-live', 'polite');
  status.textContent = 'Loading project';
  const connection = document.createElement('output');
  connection.className = 'connection-status';
  connection.setAttribute('aria-live', 'polite');
  const actions = document.createElement('div');
  actions.className = 'project-actions';
  const settingsActions = document.querySelector('#settings-project-actions');
  const haActions = document.querySelector('#settings-ha-actions');
  const settingsStatus = document.querySelector('#settings-status');
  const projectStatus = document.querySelector('#settings-project-status');
  projectStatus.className = 'settings-status-details';
  projectStatus.append(name, status, connection);
  const notice = document.createElement('section');
  notice.className = 'app-notice';
  notice.hidden = true;
  notice.setAttribute('role', 'alert');
  const noticeText = document.createElement('span');
  let stateError = '';
  const dismiss = document.createElement('button');
  dismiss.type = 'button';
  dismiss.textContent = 'Dismiss';
  dismiss.setAttribute('aria-label', 'Dismiss notification');
  dismiss.addEventListener('click', () => { notice.hidden = true; });
  notice.append(noticeText, dismiss);
  function showError(error) {
    const message = error.message || String(error);
    status.textContent = message;
    status.dataset.state = 'error';
    settingsStatus.textContent = message;
    noticeText.textContent = message;
    notice.hidden = false;
  }
  const buttons = {};
  const addButton = (key, text, action, container = actions) => {
    const button = document.createElement('button');
    button.type = 'button';
    button.textContent = text;
    button.addEventListener('click', () => {
      notice.hidden = true;
      settingsStatus.textContent = '';
      Promise.resolve().then(action).catch(showError);
    });
    buttons[key] = button;
    container.append(button);
    return button;
  };
  addButton('publish', 'Publish', onPublish);
  addButton('discard', 'Discard changes', onDiscard);
  const iconButton = (key, label, action, drawing, container = actions) => {
    const button = addButton(key, label, action, container);
    button.className = 'icon-button';
    button.title = label;
    button.setAttribute('aria-label', label);
    button.innerHTML = `<svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round" aria-hidden="true" focusable="false">${drawing}</svg>`;
    return button;
  };
  const edit = iconButton('edit', 'Edit mode', onEdit, '<path d="m4 15 11-11 5 5-11 11-6 1zM13 6l5 5M4 15l5 5"/>');
  edit.id = 'toggle-edit-mode';
  if (embedded) {
    const refresh = iconButton('refresh', 'Refresh house viewer', onRefresh, '<path d="M20 7v5h-5M4 17v-5h5"/><path d="M6 6a8 8 0 0 1 13 3l1 3M4 12l1 3a8 8 0 0 0 13 3"/>', document.querySelector('#settings-viewer-actions'));
    refresh.id = 'refresh-viewer';
  }
  const panels = iconButton('panels', 'Hide panels', () => {
    panelsHidden = !panelsHidden;
    document.body.classList.toggle('panels-hidden', panelsHidden);
    const label = panelsHidden ? 'Show panels' : 'Hide panels';
    panels.title = label;
    panels.setAttribute('aria-label', label);
    panels.setAttribute('aria-expanded', String(!panelsHidden));
    onPanelsChange?.(panelsHidden);
  }, '<path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12Z"/><circle cx="12" cy="12" r="3"/>');
  panels.id = 'toggle-panels';
  panels.setAttribute('aria-expanded', 'true');
  panels.setAttribute('aria-controls', 'camera-bar editor-panel right-dock monitoring-panels');
  const settings = iconButton('settings', 'Settings', onSettings, '<path fill="currentColor" stroke="none" fill-rule="evenodd" d="M19.14 12.94c.04-.31.06-.62.06-.94s-.02-.63-.07-.94l2.03-1.58a.5.5 0 0 0 .12-.61l-1.92-3.32a.49.49 0 0 0-.59-.22l-2.39.96c-.5-.38-1.03-.7-1.62-.94l-.36-2.54A.48.48 0 0 0 13.92 2h-3.84c-.24 0-.43.17-.47.41l-.36 2.54c-.59.24-1.13.57-1.62.94l-2.39-.96a.49.49 0 0 0-.59.22L2.73 8.47a.5.5 0 0 0 .12.61l2.03 1.58c-.05.31-.08.62-.08.94s.02.63.07.94l-2.03 1.58a.5.5 0 0 0-.12.61l1.92 3.32c.12.22.37.29.59.22l2.39-.96c.5.38 1.03.7 1.62.94l.36 2.54c.05.24.24.41.48.41h3.84c.24 0 .44-.17.47-.41l.36-2.54c.59-.24 1.13-.56 1.62-.94l2.39.96c.22.08.47 0 .59-.22l1.92-3.32a.5.5 0 0 0-.12-.61l-2.01-1.18ZM12 15.6a3.6 3.6 0 1 1 0-7.2 3.6 3.6 0 0 1 0 7.2Z"/>');
  settings.id = 'open-settings';
  settings.setAttribute('aria-haspopup', 'dialog');
  settings.setAttribute('aria-controls', 'settings-dialog');
  addButton('haAuthorize', 'HA proxy access', onHaAuthorize, haActions);
  buttons.haAuthorize.hidden = true;
  addButton('recover', 'Import local recovery', onRecover, settingsActions);
  addButton('copy', 'Save as copy', onCopy, settingsActions);
  addButton('controls', 'Enable live controls', async () => {
    const enabled = await onControls();
    buttons.controls.textContent = enabled ? 'Disable live controls' : 'Enable live controls';
    buttons.controls.setAttribute('aria-pressed', String(enabled));
  }, haActions);
  buttons.recover.hidden = true;
  buttons.copy.hidden = true;
  bar.append(actions);
  document.querySelector('main').append(bar, notice);
  return {
    update({ mode = 'published', saveStatus = '', projectName, canEdit = true, recovery = false, conflict = false, haProxyTokenRequired = false, busy = false, hasPublication = true, errorMessage = '', controlsEnabled = false, connected = false }) {
      const editing = mode === 'edit';
      name.textContent = projectName || 'mylowpolyhouse';
      status.textContent = `${editing ? 'Editing draft' : hasPublication ? 'Published model' : 'No published model'}${saveStatus ? ` · ${saveStatus}` : ''}`;
      status.dataset.state = conflict ? 'error' : '';
      for (const key of ['edit', 'publish', 'discard']) buttons[key].disabled = !canEdit || busy;
      buttons.edit.disabled ||= editing;
      buttons.publish.hidden = !editing;
      buttons.discard.hidden = !editing;
      buttons.recover.hidden = !recovery || !canEdit;
      buttons.copy.hidden = !conflict || !canEdit;
      buttons.haAuthorize.hidden = embedded || !haProxyTokenRequired;
      buttons.edit.setAttribute('aria-pressed', String(editing));
      buttons.controls.disabled = editing || busy || !connected;
      buttons.controls.textContent = controlsEnabled ? 'Disable live controls' : 'Enable live controls';
      buttons.controls.setAttribute('aria-pressed', String(controlsEnabled));
      buttons.controls.title = editing ? 'Publish or Discard changes before enabling live controls.'
        : !connected ? 'Connect Home Assistant to use live controls.' : '';
      if (errorMessage) {
        if (noticeText.textContent !== errorMessage) showError(new Error(errorMessage));
      } else if (stateError && noticeText.textContent === stateError) {
        notice.hidden = true;
      }
      stateError = errorMessage;
    },
    connection(text) { connection.textContent = text; },
    error: showError,
  };
}
