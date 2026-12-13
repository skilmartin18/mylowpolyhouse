import assert from 'node:assert/strict';
import test from 'node:test';
import { createLoadingScreen } from '../../viewer/src/app/loading-screen.js';

function fixture() {
  const message = { textContent: '' };
  const button = { hidden: true };
  const element = { hidden: false, dataset: {}, nextElementSibling: { inert: true }, querySelector: selector => selector === 'button' ? button : message };
  const viewport = { setAttribute(name, value) { this[name] = value; } };
  const clock = { tick: null, cleared: false };
  const screen = createLoadingScreen(element, viewport, {
    setIntervalFn(callback, delay) { clock.tick = callback; clock.delay = delay; return 1; },
    clearIntervalFn(timer) { assert.equal(timer, 1); clock.cleared = true; },
  });
  return { element, viewport, message, button, clock, screen };
}

test('loading rotates house preparation phrases and wraps to the beginning', () => {
  const { message, clock } = fixture();
  assert.equal(message.textContent, 'Preparing the house');
  assert.equal(clock.delay, 2400);
  for (const phrase of ['Laying the table', 'Cleaning the shed', 'Dusting the cabinets',
    'Watering the plants', 'Fluffing the cushions', 'Sweeping the porch',
    'Putting the kettle on', 'Preparing the house']) {
    clock.tick();
    assert.equal(message.textContent, phrase);
  }
});

test('phrase timer stops on the ready frame or a loading failure', () => {
  const loaded = fixture();
  loaded.screen.ready();
  assert.equal(loaded.clock.cleared, false);
  loaded.screen.rendered();
  assert.equal(loaded.clock.cleared, true);
  const failed = fixture();
  failed.screen.fail('Project unavailable');
  assert.equal(failed.clock.cleared, true);
});

test('loading screen waits for both project readiness and its rendered frame', () => {
  const { screen, element, viewport } = fixture();
  screen.rendered();
  assert.equal(element.hidden, false);
  assert.equal(element.nextElementSibling.inert, true);
  assert.equal(viewport['aria-busy'], 'true');
  screen.ready();
  assert.equal(element.hidden, false);
  screen.rendered();
  assert.equal(element.hidden, true);
  assert.equal(element.nextElementSibling.inert, false);
  assert.equal(viewport['aria-busy'], 'false');
});

test('graphics failure after loading restores the screen and blocks background controls', () => {
  const { screen, element } = fixture();
  screen.ready();
  screen.rendered();
  screen.fail('Graphics context lost');
  screen.rendered();
  assert.equal(element.hidden, false);
  assert.equal(element.nextElementSibling.inert, true);
});

test('failed loading stays covered and offers retry', () => {
  const { screen, element, viewport, message, button } = fixture();
  screen.ready();
  screen.fail('Project unavailable');
  screen.rendered();
  assert.equal(element.hidden, false);
  assert.equal(element.dataset.failed, 'true');
  assert.equal(message.textContent, 'Project unavailable');
  assert.equal(button.hidden, false);
  assert.equal(viewport['aria-busy'], 'false');
});