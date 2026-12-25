/* global document, window */

'use strict';

/**
 * Wrong Modbus answers on the change log page. The app ignores them, so they only matter while they keep coming:
 * the warning disappears by itself an hour after the last one. The counters stay available under Details.
 */
(() => {
  const WARN_MS = 60 * 60 * 1000;
  const WARNING = 'Het afgelopen uur kreeg de app antwoorden die niet bij zijn vraag hoorden. Ze zijn genegeerd. '
    + 'Leest nog een ander systeem deze warmtepomp uit? Laat er dan één tegelijk verbinden.';

  const hex = (address) => `0x${Number(address).toString(16).toUpperCase().padStart(4, '0')}`;
  const time = (ms) => new Date(ms).toLocaleString('nl-NL', {
    day: '2-digit', month: '2-digit', hour: '2-digit', minute: '2-digit', second: '2-digit',
  });

  function mismatchDetail(m) {
    const start = hex(m.start);
    if (m.kind === 'echo' && m.receivedAddress !== m.start) return `schrijfactie ${start}: echo voor ${hex(m.receivedAddress)}`;
    if (m.kind === 'echo') return `schrijfactie ${start}: verstuurd ${m.expected}, echo ${m.received}`;
    if (m.fc === 1) return `coil ${start} (${m.expected} byte gevraagd, ${m.received} ontvangen)`;
    return `blok ${start} (${m.expected} gevraagd, ${m.received} ontvangen)`;
  }

  function unconfirmedDetail(u) {
    const from = u.previous === null ? 'eerste lezing' : u.previous;
    return `${hex(u.address)}: ${from} → ${u.first}, herlezen ${u.second}`;
  }

  /** `now` is the time of the app: the clock of the browser may differ. */
  function describe(stats, now) {
    const lines = [];
    const last = [];
    if (stats?.mismatches > 0 && stats.lastMismatch) {
      const m = stats.lastMismatch;
      last.push(m.at);
      lines.push(`Verworpen Modbus-antwoorden: ${stats.mismatches} · laatste ${time(m.at)}, ${mismatchDetail(m)}`);
    }
    if (stats?.unconfirmed > 0 && stats.lastUnconfirmed) {
      const u = stats.lastUnconfirmed;
      last.push(u.at);
      lines.push(`Niet bevestigd: ${stats.unconfirmed} · laatste ${time(u.at)}, ${unconfirmedDetail(u)}`);
    }
    return { warning: last.some((at) => now - at < WARN_MS) ? WARNING : '', details: lines.join('\n') };
  }

  function show({ warning, details }) {
    const warningEl = document.getElementById('response-warning');
    // A screen reader reads the warning again whenever it is set, and the page refreshes every 15 seconds
    if (warningEl.textContent !== warning) warningEl.textContent = warning;
    warningEl.hidden = !warning;
    document.getElementById('response-details-text').textContent = details;
    document.getElementById('response-details').hidden = !details;
  }

  window.adlarResponseStats = {
    describe,
    load() {
      return fetch('/api/modbus-stats')
        .then(async (r) => show(describe(r.ok ? await r.json() : null, Date.parse(r.headers.get('date')) || Date.now())))
        .catch(() => show(describe(null, 0)));
    },
  };
})();
