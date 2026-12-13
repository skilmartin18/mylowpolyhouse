export function el(tag, text, className) {
  const node = document.createElement(tag);
  if (text != null) node.textContent = text;
  if (className) node.className = className;
  return node;
}

export function installWidgetStyle(url) {
  const link = el('link');
  link.rel = 'stylesheet';
  link.href = url.href;
  document.head.append(link);
  return () => link.remove();
}

const numberFormat = new Intl.NumberFormat(undefined, { maximumFractionDigits: 1 });

export function formatNumericValue(value, locale) {
  const numeric = typeof value === 'number' ? value
    : typeof value === 'string' && /^[+-]?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i.test(value.trim())
      ? Number(value) : NaN;
  return Number.isFinite(numeric)
    ? (locale === undefined ? numberFormat : new Intl.NumberFormat(locale, { maximumFractionDigits: 1 })).format(numeric)
    : String(value);
}

export function metricText(value, unit = '', locale) {
  return Number.isFinite(value)
    ? `${formatNumericValue(value, locale)}${unit ? ` ${unit}` : ''}`
    : 'Not provided';
}

export function isolatePointers(element) {
  for (const type of ['pointerdown', 'pointermove', 'pointerup', 'wheel', 'dblclick']) {
    element.addEventListener(type, event => event.stopPropagation());
  }
}

export function isolateDialog(dialog) {
  isolatePointers(dialog);
  dialog.addEventListener('keydown', event => event.stopPropagation());
}
