export function createThemeSettings({ root, control, storage, themeColor }) {
  function apply(theme) {
    const selected = theme === 'light' ? 'light' : 'dark';
    root.dataset.theme = selected;
    themeColor?.setAttribute('content', selected === 'dark' ? '#181c1b' : '#f4f7f5');
    for (const input of control.querySelectorAll('input')) input.checked = input.value === selected;
  }
  let saved;
  try { saved = storage?.getItem('mylowpolyhouse.theme'); } catch {}
  apply(saved);
  const change = event => {
    const theme = event.target.value;
    if (theme !== 'dark' && theme !== 'light') return;
    apply(theme);
    try { storage?.setItem('mylowpolyhouse.theme', theme); } catch {}
  };
  control.addEventListener('change', change);
  return { dispose() { control.removeEventListener('change', change); } };
}