/* global window */

'use strict';

/**
 * Calculations for the page with charts: reads the file with measured values and adds up periods. No drawing here.
 *
 * The layout of the file is in ADR-073 and lib/shared/measurement-history.ts. Rules:
 * - an average weighs by the measured time;
 * - COP over a period = sum of the heat / sum of the electricity, never the average of separate COPs;
 * - what was not measured is null, never 0;
 * - days are days in the time zone of Homey, also when the clocks change;
 * - a setting has the value that the next change started from; before the first reading it is not known.
 */
(() => {
  const NO_VALUE = -0x8000;
  const NO_TOTAL = -0x80000000;
  const HEADER_BYTES = 64;
  const RECORD_HEAD_BYTES = 16;
  const COLUMN_BYTES = 6;
  const HOUR = 3_600_000;
  const DAY = 24 * HOUR;
  /** With less electricity than this in one point (250 W during 5 minutes) a COP says nothing */
  const MIN_COP_WH = 20;

  /** The records of the last 31 days in the order of time; NaN where nothing was measured. */
  function parse(buffer, { values, totals }, now) {
    const view = new DataView(buffer);
    const magic = buffer.byteLength > HEADER_BYTES ? String.fromCharCode(...new Uint8Array(buffer, 0, 4)) : '';
    if (magic !== 'ADLH' || view.getUint16(4, true) !== 1) throw new Error('Unknown file format');
    const bytes = view.getUint16(6, true);
    const n = view.getUint32(8, true);
    const step = view.getUint32(12, true) * 1000;
    if (buffer.byteLength !== HEADER_BYTES + n * bytes) throw new Error('Incomplete file');

    const lastSlot = Math.floor(now / step);
    const firstSlot = lastSlot - n + 1;
    const empty = () => new Float64Array(n).fill(NaN);
    const model = {
      n,
      step,
      now,
      start: firstSlot * step,
      end: (lastSlot + 1) * step,
      seconds: new Float64Array(n),
      values: Object.fromEntries(Object.keys(values).map((id) => [id, { min: empty(), average: empty(), max: empty() }])),
      totals: Object.fromEntries(Object.keys(totals).map((id) => [id, empty()])),
      first: null,
    };
    for (let i = 0; i < n; i++) {
      const slot = firstSlot + i;
      const at = HEADER_BYTES + (slot % n) * bytes;
      // Another time: a record of an earlier round, so nothing was measured in this one
      if (view.getUint32(at, true) !== (slot * step) / 1000) continue;
      model.seconds[i] = Math.min(view.getUint16(at + 4, true), step / 1000);
      model.first ??= slot * step;
      for (const [id, [position, factor]] of Object.entries(values)) {
        const column = at + RECORD_HEAD_BYTES + position * COLUMN_BYTES;
        if (view.getInt16(column + 2, true) === NO_VALUE) continue;
        ['min', 'average', 'max'].forEach((part, p) => {
          model.values[id][part][i] = view.getInt16(column + p * 2, true) / factor;
        });
      }
      for (const [id, [position, factor]] of Object.entries(totals)) {
        const stored = view.getInt32(at + RECORD_HEAD_BYTES + position * COLUMN_BYTES, true);
        if (stored !== NO_TOTAL) model.totals[id][i] = stored / factor;
      }
    }
    return model;
  }

  const has = (list) => list.some((value) => !Number.isNaN(value));
  const hasValue = (model, id) => has(model.values[id].average);
  const hasTotal = (model, id) => has(model.totals[id]);

  /** Until when something was measured, or null */
  function lastMeasured({
    n, now, start, step, seconds,
  }) {
    for (let i = n - 1; i >= 0; i--) if (seconds[i]) return Math.min(now, start + (i + 1) * step);
    return null;
  }

  const indexOf = (model, time) => Math.max(0, Math.min(model.n, Math.round((time - model.start) / model.step)));

  /** Lowest, average and highest of one value over records i0 up to i1, or null. */
  function summarize(model, id, i0, i1) {
    const { min, average, max } = model.values[id];
    let time = 0;
    let sum = 0;
    let lowest = Infinity;
    let highest = -Infinity;
    for (let i = i0; i < i1; i++) {
      if (Number.isNaN(average[i])) continue;
      const weight = Math.max(1, model.seconds[i]);
      time += weight;
      sum += average[i] * weight;
      lowest = Math.min(lowest, min[i]);
      highest = Math.max(highest, max[i]);
    }
    return time ? { min: lowest, average: sum / time, max: highest } : null;
  }

  /** Sum of one total, or null when it was not measured at all. */
  function add(model, id, i0, i1) {
    let sum = null;
    for (let i = i0; i < i1; i++) if (!Number.isNaN(model.totals[id][i])) sum = (sum ?? 0) + model.totals[id][i];
    return sum;
  }

  /** Sums of two totals over the records that have both; null when there are none. */
  function addBoth(model, a, b, i0, i1) {
    let sums = null;
    for (let i = i0; i < i1; i++) {
      const first = model.totals[a][i];
      const second = model.totals[b][i];
      if (Number.isNaN(first) || Number.isNaN(second)) continue;
      sums ??= [0, 0];
      sums[0] += first;
      sums[1] += second;
    }
    return sums;
  }

  /** COP of one point in the chart. */
  function copPoint(model, i0, i1) {
    const sums = addBoth(model, 'heat', 'energy', i0, i1);
    return sums && sums[0] > 0 && sums[1] >= MIN_COP_WH ? sums[0] / sums[1] : null;
  }

  /** Costs per hour of one point in the chart. */
  function costPoint(model, i0, i1) {
    let cost = 0;
    let seconds = 0;
    for (let i = i0; i < i1; i++) {
      if (Number.isNaN(model.totals.cost[i])) continue;
      cost += model.totals.cost[i];
      seconds += model.seconds[i];
    }
    return seconds > 0 ? (cost * 3600) / seconds : null;
  }

  /** Totals between two moments; energy and heat in kWh, times in hours, `measured` is the part that was measured. */
  function period(model, t0, t1) {
    const i0 = indexOf(model, t0);
    const i1 = indexOf(model, t1);
    const cop = addBoth(model, 'heat', 'energy', i0, i1);
    const price = addBoth(model, 'cost', 'energy', i0, i1);
    const scaled = (value, factor) => (value === null ? null : value / factor);
    let seconds = 0;
    let defrosting = null;
    for (let i = i0; i < i1; i++) {
      seconds += model.seconds[i];
      const part = model.values.defrosting.average[i];
      if (!Number.isNaN(part)) defrosting = (defrosting ?? 0) + part * model.seconds[i];
    }
    const elapsed = (Math.min(t1, model.now) - Math.max(t0, model.start)) / 1000;
    return {
      heat: scaled(add(model, 'heat', i0, i1), 1000),
      energy: scaled(add(model, 'energy', i0, i1), 1000),
      cop: cop && cop[1] > 0 ? cop[0] / cop[1] : null,
      cost: add(model, 'cost', i0, i1),
      price: price && price[1] > 0 ? (price[0] * 1000) / price[1] : null,
      starts: add(model, 'starts', i0, i1),
      runtime: scaled(add(model, 'runtime', i0, i1), 3600),
      defrosting: scaled(defrosting, 3600),
      outdoor: summarize(model, 'outdoor', i0, i1)?.average ?? null,
      measured: elapsed > 0 ? Math.min(1, seconds / elapsed) : 0,
    };
  }

  /** Average while the compressor runs. Per 5 minutes only the running time is known, so a value weighs by that. */
  function whileRunning(model, id, i0, i1) {
    let running = 0;
    let sum = 0;
    for (let i = i0; i < i1; i++) {
      const runtime = model.totals.runtime[i];
      const average = model.values[id].average[i];
      if (!(runtime > 0) || Number.isNaN(average)) continue;
      running += runtime;
      // The compressor frequency is 0 when it does not run, so its average over time is too low
      sum += average * (id === 'compressor' ? model.seconds[i] : runtime);
    }
    return running ? sum / running : null;
  }

  /** The same time before and after a moment, in whole hours up to 3 days; null within an hour of the start or the end. */
  function beforeAfter(model, time) {
    const room = Math.min(3 * DAY, model.now - time, time - (model.first ?? time));
    const span = Math.floor(room / HOUR) * HOUR;
    if (span < HOUR) return null;
    const part = (from, to) => {
      const indexes = [indexOf(model, from), indexOf(model, to)];
      return {
        ...period(model, from, to),
        frequency: whileRunning(model, 'compressor', ...indexes),
        supply: whileRunning(model, 'supply', ...indexes),
      };
    };
    return { span, before: part(time - span, time), after: part(time, time + span) };
  }

  /** The value of a setting at a moment, or null when the app did not know it then. */
  function settingAt({ settings, changes }, code, time) {
    const setting = settings.find((candidate) => candidate.code === code);
    if (!setting || time < setting.since) return null;
    const next = changes.find((change) => change.code === code && change.time > time);
    return next ? next.from : setting.value;
  }

  /** Set temperatures that the app or the heat pump adjusts all day, not someone who changes a setting */
  function isAutomatic({ settings }, { code, origin }) {
    return origin === 'adaptive'
      || (origin.startsWith('external') && settings.some((setting) => setting.code === code && setting.followsCurve));
  }

  /** Local time in the time zone of Homey; the browser may be in another one. */
  function createZone(timeZone) {
    const format = new Intl.DateTimeFormat('en-US', {
      timeZone, hourCycle: 'h23', year: 'numeric', month: 'numeric', day: 'numeric', hour: 'numeric', minute: 'numeric',
    });
    const offsets = new Map();
    const offset = (time) => {
      const quarter = Math.floor(time / 900_000) * 900_000;
      if (!offsets.has(quarter)) {
        const part = Object.fromEntries(format.formatToParts(quarter).map(({ type, value }) => [type, Number(value)]));
        offsets.set(quarter, Date.UTC(part.year, part.month - 1, part.day, part.hour, part.minute) - quarter);
      }
      return offsets.get(quarter);
    };
    /** Local time as if it were UTC, so the getUTC functions give the local parts */
    const local = (time) => time + offset(time);
    const toUtc = (wall) => {
      const guess = wall - offset(wall);
      return wall - offset(guess);
    };
    const dayStart = (time) => toUtc(Math.floor(local(time) / DAY) * DAY);
    const nextDay = (time) => dayStart(dayStart(time) + 1.5 * DAY);
    /** Moments for the time axis: whole local hours or days */
    const ticks = (t0, t1, step) => {
      const moments = new Set();
      const first = Math.floor(local(t0) / DAY) * DAY;
      const last = local(t1);
      if (step >= DAY) {
        const days = Math.round(step / DAY);
        for (let wall = first; wall <= last; wall += DAY) if ((wall / DAY) % days === 0) moments.add(toUtc(wall));
      } else {
        for (let wall = first; wall <= last + HOUR; wall += step) moments.add(toUtc(wall));
      }
      return [...moments].filter((time) => time >= t0 && time <= t1).sort((a, b) => a - b);
    };
    const pad = (value) => String(value).padStart(2, '0');
    const stamp = (time) => {
      const date = new Date(local(time));
      return `${date.getUTCFullYear()}-${pad(date.getUTCMonth() + 1)}-${pad(date.getUTCDate())} ${pad(date.getUTCHours())}:${pad(date.getUTCMinutes())}`;
    };
    return {
      local, dayStart, nextDay, ticks, stamp,
    };
  }

  /** Every day with measured values, the newest first. */
  function days(model, zone) {
    const list = [];
    if (model.first === null) return list;
    for (let day = zone.dayStart(model.first); day < model.end; day = zone.nextDay(day)) {
      const next = zone.nextDay(day);
      const totals = period(model, Math.max(day, model.start), Math.min(next, model.end));
      if (totals.measured > 0) list.unshift({ start: day, end: next, ...totals });
    }
    return list;
  }

  /**
   * One line per 5 minutes with everything that was measured, in the resolution of the file.
   *
   * @param columns the values to write: { id, name, decimals, scale }
   * @param settings the settings to write: { name, at(time) }
   */
  function csv(model, zone, t0, t1, columns, texts, comma, settings = []) {
    const separator = comma ? ';' : ',';
    const number = (value, decimals) => {
      if (Number.isNaN(value)) return '';
      return comma ? value.toFixed(decimals).replace('.', ',') : value.toFixed(decimals);
    };
    const text = (value) => `"${value.replace(/"/g, '""')}"`;
    const sums = [
      ['energy', 0.001, 6], ['heat', 0.001, 6], ['cost', 1, 6], ['starts', 1, 0], ['runtime', 1, 0],
    ].filter(([id]) => hasTotal(model, id));
    const lines = [[
      texts.time, texts.utc, texts.measured,
      ...columns.flatMap(({ name }) => ['min', 'average', 'max'].map((part) => `${name}, ${texts[part]}`)),
      ...sums.map(([id]) => texts[id]),
      texts.defrosting,
      ...settings.map(({ name }) => name),
    ].map(text).join(separator)];
    for (let i = indexOf(model, t0); i < indexOf(model, t1); i++) {
      const time = model.start + i * model.step;
      if (time > model.now) break;
      lines.push([
        zone.stamp(time),
        new Date(time).toISOString(),
        String(model.seconds[i]),
        ...columns.flatMap(({ id, scale = 1, decimals }) => (
          ['min', 'average', 'max'].map((part) => number(model.values[id][part][i] * scale, decimals))
        )),
        ...sums.map(([id, scale, decimals]) => number(model.totals[id][i] * scale, decimals)),
        number(model.values.defrosting.average[i], 3),
        ...settings.map(({ at }) => String(at(time + model.step - 1) ?? '').replace('.', comma ? ',' : '.')),
      ].join(separator));
    }
    // The first character tells Excel that this is UTF-8
    return `\ufeff${lines.join('\r\n')}\r\n`;
  }

  window.adlarChartData = {
    parse,
    indexOf,
    summarize,
    copPoint,
    costPoint,
    period,
    whileRunning,
    beforeAfter,
    settingAt,
    isAutomatic,
    createZone,
    days,
    csv,
    hasValue,
    hasTotal,
    lastMeasured,
  };
})();
