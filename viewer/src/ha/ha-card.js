import { VIEW_PRESETS, createReadOnlyViewer } from '../scene/viewer-core.js';
import { validateLayout } from '../editor/editor-state.js';
import {
  extractHaAtmosphere,
  extractHaGraphics,
  extractHaLightLevels,
  extractHaRoomBadges,
} from './ha-bindings.js';

const CARD_STYLES = `
  :host {
    display: block;
    font-family: var(--primary-font-family, system-ui, sans-serif);
  }
  ha-card, .ha-card-shell {
    position: relative;
    overflow: hidden;
    border-radius: var(--ha-card-border-radius, 12px);
    background: var(--ha-card-background, var(--card-background-color, #f9f8ef));
    border: var(--ha-card-border-width, 1px) solid var(--ha-card-border-color, var(--divider-color, #d6dacb));
    box-shadow: var(--ha-card-box-shadow, none);
  }
  .viewport {
    position: relative;
    width: 100%;
    height: var(--house-model-height, 520px);
    overflow: hidden;
    background: radial-gradient(ellipse at 47% 50%, var(--sky-center, #faf8ea) 5%, var(--sky-edge, #e8ebdf) 76%);
  }
  .viewport canvas {
    position: absolute;
    inset: 0;
    display: block;
    cursor: grab;
  }
  .viewport canvas:active { cursor: grabbing; }
  .label-overlay { position: absolute; inset: 0; pointer-events: none; }
  .model-label {
    border-radius: 5px;
    padding: .17em .46em;
    font-size: clamp(.58rem, 1vw, .76rem);
    font-weight: 650;
    white-space: nowrap;
    color: #283126;
    background: #fffcf0e8;
    box-shadow: 0 1px 3px #35372924;
    display: inline-flex;
    align-items: center;
    gap: .35em;
  }
  .model-label.outdoor { color: #f7f8e9; background: #314333e8; }
  .label-badge {
    font-weight: 700;
    color: #263b2b;
    background: #e3ebda;
    border-radius: 4px;
    padding: .05em .32em;
    font-size: .92em;
  }
  .hud-top {
    position: absolute;
    top: 10px;
    left: 10px;
    right: 10px;
    z-index: 2;
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: 8px;
    pointer-events: none;
    flex-wrap: wrap;
  }
  .card-title {
    pointer-events: auto;
    font-size: .88rem;
    font-weight: 700;
    color: #263b2b;
    background: #f9f8efe6;
    border: 1px solid #d6dacb;
    border-radius: 9px;
    padding: .34rem .68rem;
  }
  .nav-pills {
    pointer-events: auto;
    display: inline-flex;
    gap: 2px;
    background: #f9f8efe6;
    border: 1px solid #d6dacb;
    border-radius: 10px;
    padding: 3px;
  }
  .nav-pills button, .layer-bar button {
    border: 0;
    border-radius: 7px;
    background: transparent;
    color: #4c594a;
    font: inherit;
    font-size: .74rem;
    font-weight: 650;
    padding: .34rem .62rem;
    cursor: pointer;
  }
  .nav-pills button:hover, .layer-bar button:hover { background: #e7ebdd; }
  .nav-pills button[aria-pressed="true"] { background: #263b2b; color: white; }
  .layer-bar {
    position: absolute;
    bottom: 10px;
    right: 10px;
    z-index: 2;
    display: inline-flex;
    flex-wrap: wrap;
    max-width: calc(100% - 20px);
    align-items: center;
    gap: 8px;
    background: #f9f8efe6;
    border: 1px solid #d6dacb;
    border-radius: 10px;
    padding: .32rem .6rem;
    font-size: .73rem;
    color: #263b2b;
  }
  .layer-bar label { display: inline-flex; align-items: center; gap: 4px; cursor: pointer; }
  .layer-bar input { accent-color: #263b2b; margin: 0; }
  .error-banner {
    position: absolute;
    inset: auto 12px 12px 12px;
    z-index: 3;
    padding: .55rem .75rem;
    border-radius: 8px;
    background: #faecea;
    border: 1px solid #d7a39e;
    color: #7c1f1f;
    font-size: .78rem;
  }
  .demo-banner {
    position: absolute;
    top: 60px;
    left: 12px;
    z-index: 2;
    max-width: calc(100% - 24px);
    padding: .5rem .75rem;
    border: 1px solid #d6dacb;
    border-radius: 8px;
    background: #f9f8efe6;
    color: #263b2b;
    font-size: .78rem;
  }
`;

export class HouseModelCard extends HTMLElement {
  constructor() {
    super();
    this.attachShadow({ mode: 'open' });
    this._config = {};
    this._hass = null;
    this._viewer = null;
    this._loadedLayoutUrl = null;
    this._clockTimer = null;
  }

  static getStubConfig() {
    return {
      title: 'mylowpolyhouse',
      layout_url: '/local/house-model/house-model-layout.json',
      height: '520px',
      show_controls: true,
      interactive_lights: false,
      weather_entity: 'weather.home',
      season: 'auto',
      lights: {},
      room_sensors: {},
      graphics: {},
    };
  }

  getCardSize() {
    return 8;
  }

  setConfig(config) {
    if (!config || typeof config !== 'object') {
      throw new Error('Invalid house-model-card configuration');
    }
    this._config = {
      title: '',
      layout_url: '',
      height: '520px',
      show_controls: true,
      interactive_lights: false,
      season: 'auto',
      lights: {},
      room_sensors: {},
      graphics: {},
      ...config,
    };
    if (this.isConnected) {
      this._renderShell();
      this._initViewer();
    }
  }

  set hass(hass) {
    this._hass = hass;
    this._syncFromHass();
  }

  connectedCallback() {
    this._renderShell();
    this._initViewer();
    // Refresh solar time every 60 seconds
    this._clockTimer = window.setInterval(() => this._syncFromHass(), 60000);
  }

  disconnectedCallback() {
    if (this._clockTimer) {
      window.clearInterval(this._clockTimer);
      this._clockTimer = null;
    }
    if (this._viewer) {
      this._viewer.dispose();
      this._viewer = null;
    }
  }

  _renderShell() {
    const cfg = this._config;
    const showControls = cfg.show_controls !== false;
    const titleHtml = cfg.title ? `<div class="card-title">${this._escape(cfg.title)}</div>` : '';
    const controlsHtml = showControls ? `
      <div class="hud-top">
        ${titleHtml}
        <nav class="nav-pills" aria-label="Model views">
          <button type="button" data-view="inside">Inside</button>
          <button type="button" data-view="exterior">Exterior</button>
          <button type="button" data-view="garden">Garden</button>
          <button type="button" data-view="site">Site</button>
        </nav>
      </div>
      <div class="layer-bar" aria-label="Model layers">
        <label><input id="ha-roofs" type="checkbox"> Roofs</label>
        <label><input id="ha-models" type="checkbox" checked> Models</label>
        <label><input id="ha-labels" type="checkbox" checked> Room labels</label>
        <label><input id="ha-entity-labels" type="checkbox" checked> Entity labels</label>
        <button id="ha-reset" type="button">Reset</button>
      </div>
    ` : (titleHtml ? `<div class="hud-top">${titleHtml}</div>` : '');

    this.shadowRoot.innerHTML = `
      <style>${CARD_STYLES}</style>
      <ha-card class="ha-card-shell">
        <div class="viewport" id="ha-viewport" style="--house-model-height: ${this._escape(cfg.height || '520px')}">
          ${controlsHtml}
          <div class="demo-banner" ${Object.hasOwn(cfg, 'layout') || cfg.layout_url ? 'hidden' : ''}>Synthetic example preview · no project saved</div>
          <div class="error-banner" id="ha-error" hidden></div>
        </div>
      </ha-card>
    `;

    this._viewport = this.shadowRoot.querySelector('#ha-viewport');
    this._errorEl = this.shadowRoot.querySelector('#ha-error');
    this._roofsInput = this.shadowRoot.querySelector('#ha-roofs');
    this._modelsInput = this.shadowRoot.querySelector('#ha-models');
    this._labelsInput = this.shadowRoot.querySelector('#ha-labels');
    this._entityLabelsInput = this.shadowRoot.querySelector('#ha-entity-labels');
    this._viewButtons = [...this.shadowRoot.querySelectorAll('[data-view]')];

    for (const btn of this._viewButtons) {
      btn.addEventListener('click', () => {
        if (!this._viewer) return;
        this._viewer.setView(btn.dataset.view);
        this._syncControlState();
      });
    }
    if (this._roofsInput) {
      this._roofsInput.addEventListener('change', () => this._viewer?.setLayers({ roofs: this._roofsInput.checked }));
    }
    if (this._modelsInput) {
      this._modelsInput.addEventListener('change', () => this._viewer?.setLayers({ models: this._modelsInput.checked }));
    }
    if (this._labelsInput) {
      this._labelsInput.addEventListener('change', () => this._viewer?.setLayers({ labels: this._labelsInput.checked }));
    }
    if (this._entityLabelsInput) {
      this._entityLabelsInput.addEventListener('change', () => this._viewer?.setLayers({ entityLabels: this._entityLabelsInput.checked }));
    }
    this.shadowRoot.querySelector('#ha-reset')?.addEventListener('click', () => this._viewer?.resetCamera());
  }

  async _initViewer() {
    if (this._viewer) {
      this._viewer.dispose();
      this._viewer = null;
    }
    if (!this._viewport) return;

    let layout = null;
    if (Object.hasOwn(this._config, 'layout')) {
      try {
        layout = validateLayout(this._config.layout);
      } catch (err) {
        this._showError(`Configured layout is invalid (${err.message}). No example has been loaded.`);
        return;
      }
    } else if (this._config.layout_url) {
      try {
        const res = await fetch(this._config.layout_url, { cache: 'no-cache' });
        if (!res.ok) throw new Error(`HTTP ${res.status}`);
        layout = validateLayout(await res.json());
        this._loadedLayoutUrl = this._config.layout_url;
      } catch (err) {
        this._showError(`Could not load layout from ${this._config.layout_url} (${err.message}). No example has been loaded.`);
        return;
      }
    }

    try {
      this._viewer = createReadOnlyViewer(this._viewport, {
        layout,
        defaultView: VIEW_PRESETS[this._config.default_view] ? this._config.default_view : null,
        onLightClick: layout && this._config.interactive_lights !== false
          ? lightName => this._toggleBoundLight(lightName)
          : null,
        onEntityClick: details => {
          if (details?.entityId) this.dispatchEvent(new CustomEvent('hass-more-info', {
            detail: { entityId: details.entityId }, bubbles: true, composed: true,
          }));
        },
      });
      this._syncControlState();
      this._syncFromHass();
    } catch (err) {
      this._showError(`3D viewer failed to initialize: ${err.message}`);
    }
  }

  _toggleBoundLight(lightName) {
    if (!this._hass || !this._config.lights) return;
    const entityId = this._config.lights[lightName];
    if (!entityId) return;
    const domain = entityId.split('.')[0] || 'homeassistant';
    this._hass.callService(domain, 'toggle', { entity_id: entityId });
  }

  _syncControlState() {
    if (!this._viewer) return;
    for (const btn of this._viewButtons ?? []) {
      btn.setAttribute('aria-pressed', String(btn.dataset.view === this._viewer.view));
    }
    if (this._roofsInput) this._roofsInput.checked = this._viewer.layers.roofs;
    if (this._modelsInput) this._modelsInput.checked = this._viewer.layers.models;
    if (this._labelsInput) this._labelsInput.checked = this._viewer.layers.labels;
    if (this._entityLabelsInput) this._entityLabelsInput.checked = this._viewer.layers.entityLabels;
  }

  _syncFromHass() {
    if (!this._viewer) return;
    const atm = extractHaAtmosphere(this._hass, this._config, new Date());
    this._viewer.setAtmosphere(atm);

    const lightLevels = extractHaLightLevels(this._hass, this._config.lights);
    this._viewer.setLightStates(lightLevels);
    this._viewer.setEntityStates(this._hass?.states ?? {}, { connected: Boolean(this._hass) });

    const badges = extractHaRoomBadges(this._hass, this._config.room_sensors);
    this._viewer.setRoomBadges(badges);

    const graphics = extractHaGraphics(this._hass, this._config.graphics);
    this._viewer.setGraphicStates(graphics);
  }

  _showError(message) {
    if (!this._errorEl) return;
    this._errorEl.textContent = message;
    this._errorEl.hidden = false;
  }

  _escape(str) {
    return String(str).replace(/[&<>"']/g, ch => ({
      '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;',
    }[ch]));
  }
}

if (typeof customElements !== 'undefined' && !customElements.get('house-model-card')) {
  customElements.define('house-model-card', HouseModelCard);
}
if (typeof customElements !== 'undefined' && !customElements.get('mylowpolyhouse-card')) {
  customElements.define('mylowpolyhouse-card', class extends HouseModelCard {});
}

if (typeof window !== 'undefined') {
  window.customCards = window.customCards || [];
  if (!window.customCards.some(c => c.type === 'house-model-card')) {
    window.customCards.push({
      type: 'house-model-card',
      name: 'mylowpolyhouse (offline)',
      description: 'Read-only interactive 3D house & garden viewer synced with Home Assistant lights, weather, and sensors.',
      preview: false,
    });
  }
  if (!window.customCards.some(c => c.type === 'mylowpolyhouse-card')) {
    window.customCards.push({
      type: 'mylowpolyhouse-card',
      name: 'mylowpolyhouse (offline)',
      description: 'Offline read-only house viewer. Use the bridge card for hosted editing.',
      preview: false,
    });
  }
}
