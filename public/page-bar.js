/* global document, window, localStorage */
/**
 * The bar at the right of the navigation, the same on every page of live monitoring: light or dark, the connection with
 * the heat pump, the time of its last reading and the version of the app.
 *
 * Load it in <head>, after the stylesheets and without `defer`: the page then never shows the other theme first. The
 * stylesheets describe the light theme once, in `@media (prefers-color-scheme: light)`. A choice for light or dark
 * switches those blocks on or off; "Auto" leaves them as they are and follows the device.
 */

'use strict';

(() => {
  const STORAGE_KEY = 'adlar-schema-theme'; // the name from when only the process schema had this choice
  const THEMES = [['dark', '🌙', 'Dark'], ['light', '☀️', 'Light'], ['auto', '⚙️', 'Auto']];
  const REFRESH_MS = 5000;
  const FRESH_MS = 60_000; // like DATA_FRESH_MS of the drivers
  const TEXTS = {
    nl: {
      theme: 'Weergave',
      dark: 'Donker',
      light: 'Licht',
      auto: 'Volgt uw apparaat',
      connecting: 'Verbinden…',
      waiting: 'Wachten op eerste meting',
      online: 'Verbonden',
      degraded: 'Verbinding hapert',
      offline: 'Warmtepomp niet verbonden',
      unreachable: 'Homey niet bereikbaar',
      updated: 'Bijgewerkt',
      outdated: 'Verouderd',
      reading: 'Laatste meting van de warmtepomp',
    },
    en: {
      theme: 'Appearance',
      dark: 'Dark',
      light: 'Light',
      auto: 'Follows your device',
      connecting: 'Connecting…',
      waiting: 'Waiting for the first reading',
      online: 'Connected',
      degraded: 'Unstable connection',
      offline: 'Heat pump not connected',
      unreachable: 'Homey not reachable',
      updated: 'Updated',
      outdated: 'Outdated',
      reading: 'Last reading from the heat pump',
    },
    de: {
      theme: 'Darstellung',
      dark: 'Dunkel',
      light: 'Hell',
      auto: 'Folgt Ihrem Gerät',
      connecting: 'Verbinden…',
      waiting: 'Warten auf die erste Messung',
      online: 'Verbunden',
      degraded: 'Verbindung instabil',
      offline: 'Wärmepumpe nicht verbunden',
      unreachable: 'Homey nicht erreichbar',
      updated: 'Aktualisiert',
      outdated: 'Veraltet',
      reading: 'Letzte Messung der Wärmepumpe',
    },
    fr: {
      theme: 'Affichage',
      dark: 'Sombre',
      light: 'Clair',
      auto: 'Suit votre appareil',
      connecting: 'Connexion…',
      waiting: 'En attente de la première mesure',
      online: 'Connecté',
      degraded: 'Connexion instable',
      offline: 'Pompe à chaleur non connectée',
      unreachable: 'Homey injoignable',
      updated: 'Mis à jour',
      outdated: 'Obsolète',
      reading: 'Dernière mesure de la pompe à chaleur',
    },
  };
  // The colour of the dot
  const LEVELS = {
    online: 'good', degraded: 'warning', offline: 'bad', unreachable: 'bad',
  };
  const STATES = ['waiting', ...Object.keys(LEVELS)];

  // ── Light or dark ────────────────────────────────────────────────────────

  const root = document.documentElement;
  const system = window.matchMedia('(prefers-color-scheme: light)');
  const isTheme = (value) => THEMES.some(([id]) => id === value);
  let theme = 'auto';
  let isLight = null;
  const buttons = new Map();

  const themeRules = [...document.styleSheets].flatMap((sheet) => [...sheet.cssRules]).flatMap((rule) => {
    const scheme = /prefers-color-scheme:\s*(light|dark)/.exec(rule.media?.mediaText)?.[1];
    return scheme ? [{ media: rule.media, original: rule.media.mediaText, scheme }] : [];
  });

  function readChoice() {
    try {
      const saved = localStorage.getItem(STORAGE_KEY);
      return isTheme(saved) ? saved : 'auto';
    } catch {
      return theme; // the browser keeps nothing: the choice lasts as long as the page
    }
  }

  /** For what a page draws itself, without a stylesheet. */
  function announce() {
    const light = theme === 'auto' ? system.matches : theme === 'light';
    if (light === isLight) return;
    isLight = light;
    window.dispatchEvent(new window.Event('adlar-theme'));
  }

  function showChoice() {
    for (const [id, button] of buttons) button.setAttribute('aria-pressed', String(id === theme));
  }

  function applyTheme(choice) {
    theme = choice;
    root.setAttribute('data-theme', theme);
    root.style.colorScheme = theme === 'auto' ? 'light dark' : theme;
    for (const { media, original, scheme } of themeRules) {
      const forced = scheme === theme ? 'all' : 'not all';
      media.mediaText = theme === 'auto' ? original : forced;
    }
    showChoice();
    announce();
  }

  // ── The bar ──────────────────────────────────────────────────────────────

  let bar = null;
  let group = null;
  let connection = null;
  let updated = null;
  let state = 'connecting';
  let reading = null; // the last one: { at, ahead }, with how far the clock of Homey is ahead of this one
  const texts = () => TEXTS[root.lang] ?? TEXTS.en;

  function element(tag, className, text) {
    const node = document.createElement(tag);
    node.className = className;
    if (text) node.textContent = text;
    return node;
  }

  /** The time; with the date when it was not today. */
  function readingTime(at) {
    const date = new Date(at);
    const today = date.toDateString() === new Date().toDateString();
    return date.toLocaleString(root.lang || undefined, {
      ...(today ? { second: '2-digit' } : { day: 'numeric', month: 'short' }), hour: '2-digit', minute: '2-digit',
    });
  }

  function showReading() {
    updated.hidden = reading === null || state === null;
    const outdated = reading !== null && Date.now() + reading.ahead - reading.at > FRESH_MS;
    updated.className = `page-bar-updated ${outdated ? 'outdated' : ''}`.trim();
    updated.title = texts().reading;
    updated.textContent = reading ? `${texts()[outdated ? 'outdated' : 'updated']} ${readingTime(reading.at)}` : '';
  }

  function showTexts() {
    if (!bar) return;
    group.setAttribute('aria-label', texts().theme);
    for (const [id, button] of buttons) {
      button.title = texts()[id];
      button.setAttribute('aria-label', texts()[id]);
    }
    connection.hidden = state === null;
    connection.className = `page-bar-connection ${LEVELS[state] ?? ''}`.trim();
    // Only when it changes: a screen reader reads every new text aloud
    const label = state === null ? '' : texts()[state];
    if (connection.textContent !== label) connection.textContent = label;
    showReading();
  }

  function mount() {
    const nav = document.querySelector('nav');
    if (bar || !nav) return;
    bar = element('div', 'page-bar');
    group = element('div', 'page-bar-theme');
    group.setAttribute('role', 'group');
    for (const [id, icon, label] of THEMES) {
      const button = element('button', 'page-bar-button');
      button.type = 'button';
      button.append(element('span', 'page-bar-icon', icon), element('span', 'page-bar-label', label));
      button.addEventListener('click', () => {
        try {
          localStorage.setItem(STORAGE_KEY, id);
        } catch {
          // The choice then lasts as long as the page
        }
        applyTheme(id);
      });
      buttons.set(id, button);
      group.append(button);
    }
    connection = element('span', 'page-bar-connection');
    connection.setAttribute('role', 'status');
    // What belongs to one page only, such as Live and Demo of the process schema, comes first
    updated = element('span', 'page-bar-updated'); // not a status: it changes every few seconds
    bar.append(...nav.querySelectorAll('.schema-toolbar'), group, connection, updated);
    const version = document.querySelector('meta[name="app-version"]')?.content;
    if (version) bar.append(element('span', 'page-bar-version', `v${version}`));
    nav.append(bar);
    showChoice();
    showTexts();
  }

  // ── The connection ───────────────────────────────────────────────────────

  let source = null;
  let timer = null;

  /**
   * `online`, `degraded`, `offline`, `waiting`, `unreachable`, or null when there is no heat pump; with the measured
   * values, if there are any. Without them the time of the last reading stays.
   */
  function showConnection(next, snapshot) {
    state = next === null || STATES.includes(next) ? next : 'waiting';
    const at = snapshot?.data?.timestamp ?? snapshot?.ts;
    // By the clock of Homey, when it gives one: that of this device may be wrong
    if (at) reading = { at, ahead: (snapshot.serverNowMs ?? Date.now()) - Date.now() };
    showTexts();
  }

  async function readConnection(url) {
    try {
      const answer = await fetch(url, { cache: 'no-store' });
      if (!answer.ok) return ['unreachable'];
      if (answer.status === 204) return ['waiting'];
      const snapshot = await answer.json();
      return [snapshot.diagnostics?.connectionQuality ?? snapshot.status?.connectionState, snapshot];
    } catch {
      return ['unreachable'];
    }
  }

  async function refresh() {
    window.clearTimeout(timer);
    const url = source;
    if (!url || document.hidden) return;
    const [next, snapshot] = await readConnection(url);
    if (url !== source) return; // another heat pump was chosen in the meantime
    showConnection(next, snapshot);
    window.clearTimeout(timer);
    timer = window.setTimeout(refresh, REFRESH_MS);
  }

  /** Shows the connection from the measured values at this address, from now on; null: there is no heat pump. */
  function watch(url) {
    if (url === null) showConnection(null);
    if (url === source) return;
    source = url;
    reading = null; // that was of another heat pump
    refresh().catch(() => {}); // it shows its own failures
  }

  window.adlarPageBar = {
    isLight: () => isLight,
    /** Adds something that belongs to this page only, before the rest. */
    add(node) {
      mount();
      bar?.prepend(node);
    },
    showConnection,
    watch,
    /** After the page has set its language. */
    showTexts,
  };

  applyTheme(readChoice());
  system.addEventListener('change', announce);
  window.addEventListener('storage', ({ key }) => {
    if (key === STORAGE_KEY || key === null) applyTheme(readChoice());
  });
  // Back to a page that the browser had kept
  window.addEventListener('pageshow', ({ persisted }) => {
    if (persisted) applyTheme(readChoice());
  });
  document.addEventListener('visibilitychange', refresh);
  document.addEventListener('DOMContentLoaded', () => {
    mount();
    // A page with more than one heat pump says itself which one
    if (document.body.dataset.connection !== 'page') watch('/api/snapshot');
  });
})();
