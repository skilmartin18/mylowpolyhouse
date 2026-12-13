import { getProjectPresentation } from '../../../shared/project-document.js';

export function createPresentationSettings({ form, getProject, onChange, storage, onVisibilityChange }) {
  const title = form.elements.namedItem('title');
  const description = form.elements.namedItem('description');
  const showWeather = form.elements.namedItem('showWeather');
  const showElectricity = form.elements.namedItem('showElectricity');
  const submit = form.querySelector('button[type="submit"]');
  const status = form.querySelector('[role="status"]');
  const visibility = new Map();
  function getVisibility() {
    const project = getProject();
    const id = project.projectId ?? 'default';
    if (!visibility.has(id)) {
      const { showWeather, showElectricity } = getProjectPresentation(project);
      let saved = {};
      try {
        const raw = storage?.getItem(`mylowpolyhouse.panes.${id}`);
        if (raw) saved = JSON.parse(raw);
      } catch (error) {
        console.warn('Could not restore pane visibility preferences', error);
      }
      visibility.set(id, {
        showWeather: typeof saved?.showWeather === 'boolean' ? saved.showWeather : showWeather,
        showElectricity: typeof saved?.showElectricity === 'boolean' ? saved.showElectricity : showElectricity,
      });
    }
    return { ...visibility.get(id) };
  }
  const toggleVisibility = () => {
    const next = { showWeather: showWeather.checked, showElectricity: showElectricity.checked };
    const id = getProject().projectId ?? 'default';
    visibility.set(id, next);
    onVisibilityChange?.(next);
    try {
      storage?.setItem(`mylowpolyhouse.panes.${id}`, JSON.stringify(next));
      status.textContent = 'Pane visibility saved on this browser. No project edits made.';
    } catch (error) {
      status.textContent = `Pane visibility changed for this session, but could not be saved: ${error.message}`;
    }
  };
  showWeather.addEventListener('change', toggleVisibility);
  showElectricity.addEventListener('change', toggleVisibility);
  const apply = event => {
    event.preventDefault();
    const presentation = {
      title: title.value.trim(), description: description.value.trim(),
    };
    submit.disabled = true;
    status.textContent = 'Applying display settings...';
    Promise.resolve().then(async () => {
      getProjectPresentation({ presentation });
      const changed = await onChange(presentation);
      status.textContent = changed === false ? 'No title or description changes to apply.'
        : 'Applied in Edit mode. Publish to keep these settings or Discard changes to restore them.';
    }).catch(error => {
      status.textContent = error.message;
    }).finally(() => { submit.disabled = false; });
  };
  form.addEventListener('submit', apply);
  function refresh() {
    const config = getProjectPresentation(getProject());
    const panes = getVisibility();
    title.value = config.title;
    description.value = config.description;
    showWeather.checked = panes.showWeather;
    showElectricity.checked = panes.showElectricity;
    status.textContent = '';
  }
  refresh();
  return {
    refresh, getVisibility,
    dispose() {
      form.removeEventListener('submit', apply);
      showWeather.removeEventListener('change', toggleVisibility);
      showElectricity.removeEventListener('change', toggleVisibility);
    },
  };
}
