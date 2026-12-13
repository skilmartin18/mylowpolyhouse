const preparationMessages = [
  'Preparing the house',
  'Laying the table',
  'Cleaning the shed',
  'Dusting the cabinets',
  'Watering the plants',
  'Fluffing the cushions',
  'Sweeping the porch',
  'Putting the kettle on',
];

export function createLoadingScreen(element, viewport, {
  setIntervalFn = globalThis.setInterval,
  clearIntervalFn = globalThis.clearInterval,
} = {}) {
  let ready = false;
  let messageIndex = 0;
  const message = element.querySelector('[data-loading-message]');
  message.textContent = preparationMessages[messageIndex];
  const timer = setIntervalFn(() => {
    messageIndex = (messageIndex + 1) % preparationMessages.length;
    message.textContent = preparationMessages[messageIndex];
  }, 2400);
  const content = element.nextElementSibling;
  viewport.setAttribute('aria-busy', 'true');
  return {
    ready() { ready = true; },
    rendered() {
      if (!ready) return;
      ready = false;
      clearIntervalFn(timer);
      element.hidden = true;
      if (content) content.inert = false;
      viewport.setAttribute('aria-busy', 'false');
    },
    fail(message) {
      ready = false;
      clearIntervalFn(timer);
      element.hidden = false;
      if (content) content.inert = true;
      element.querySelector('[data-loading-message]').textContent = message;
      element.dataset.failed = 'true';
      element.querySelector('button').hidden = false;
      viewport.setAttribute('aria-busy', 'false');
    },
  };
}