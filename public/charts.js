/* global window, document */
/* eslint-disable no-use-before-define -- the drawing functions and the controls refer to each other. */

'use strict';

/**
 * Page with charts of the measured values of the last 31 days (v3.20.0, ADR-073). The calculations are in
 * charts-data.js. The page only reads: nothing here changes a setting of the heat pump.
 */
(() => {
  const data = window.adlarChartData;
  const HOUR = 3_600_000;
  const DAY = 24 * HOUR;
  const REFRESH_MS = 60_000;
  const MAX_EARLIER = 50;
  const PERIODS = [6 * HOUR, DAY, 3 * DAY, 7 * DAY, 31 * DAY];
  /** Number of records in one point of the line */
  const POINT_SIZES = [1, 2, 3, 4, 6, 12, 24, 36, 48, 72, 144];
  /** Room for the numbers on the axis, also 2.000 kPa */
  const left = 44;

  // unit: 'C' | 'Hz' | …, decimals in the tooltip, panel, colour, group. A target has a dashed line in the same colour.
  const SERIES = {
    supply: ['°C', 1, 'temperature', 'orange', 'overview'],
    return: ['°C', 1, 'temperature', 'blue', 'overview'],
    indoor: ['°C', 1, 'temperature', 'teal', 'overview'],
    indoorTarget: ['°C', 1, 'temperature', 'teal', 'control', { dashed: true }],
    dhw: ['°C', 1, 'temperature', 'amber', 'overview'],
    outdoor: ['°C', 1, 'temperature', 'pink', 'overview'],
    curve: ['°C', 1, 'control', 'blue', 'control'],
    advice: ['°C', 1, 'control', 'orange', 'control'],
    correction: ['°C', 2, 'correction', 'neutral', 'control'],
    proportional: ['°C', 2, 'correction', 'blue', 'control'],
    integral: ['°C', 2, 'correction', 'amber', 'control'],
    compressor: ['Hz', 0, 'frequency', 'green', 'overview'],
    compressorTarget: ['Hz', 0, 'frequency', 'green', 'refrigerant', { dashed: true }],
    fan: ['Hz', 0, 'frequency', 'violet', 'overview'], // Aurora III: rpm, in a chart of its own
    discharge: ['°C', 1, 'refrigerant', 'orange', 'refrigerant'],
    condensation: ['°C', 1, 'refrigerant', 'violet', 'refrigerant'],
    suction: ['°C', 1, 'refrigerant', 'teal', 'refrigerant'],
    evaporation: ['°C', 1, 'refrigerant', 'blue', 'refrigerant'],
    outerCoil: ['°C', 1, 'refrigerant', 'amber', 'refrigerant'],
    highPressure: ['kPa', 0, 'pressure', 'orange', 'refrigerant'],
    lowPressure: ['kPa', 0, 'pressure', 'blue', 'refrigerant'],
    eev: ['steps', 0, 'valves', 'blue', 'refrigerant'],
    evi: ['steps', 0, 'valves', 'orange', 'refrigerant'],
    heatPower: ['kW', 2, 'power', 'red', 'overview'],
    power: ['kW', 2, 'power', 'violet', 'overview', { scale: 0.001 }],
    cop: ['', 2, 'cop', 'neutral', 'overview', { total: 'heat', point: data.copPoint }],
    flow: ['L/min', 1, 'flow', 'neutral', 'overview'],
    pumpPwm: ['%', 0, 'pump', 'neutral', 'refrigerant'],
    price: ['perKwh', 3, 'price', 'neutral', 'costs'],
    cost: ['perHour', 2, 'cost', 'amber', 'costs', { total: 'cost', point: data.costPoint }],
  };
  // Decimals in the CSV: the resolution of the file
  const CSV_DECIMALS = {
    compressor: 1, compressorTarget: 1, fan: 1, pumpPwm: 1, power: 3, eev: 0, evi: 0, price: 3, highPressure: 0, lowPressure: 0,
  };
  const PANELS = [
    ['temperature', 190], ['control', 120], ['correction', 100, true], ['frequency', 120, true], ['fan', 85, true],
    ['refrigerant', 180], ['pressure', 120, true], ['valves', 95, true], ['power', 120, true], ['cop', 95, true], ['flow', 85, true], ['pump', 85, true],
    ['price', 95, true], ['cost', 95, true],
  ];
  const VIEWS = {
    overview: ['supply', 'return', 'indoor', 'outdoor', 'compressor', 'fan', 'heatPower', 'power', 'cop'],
    refrigerant: ['compressor', 'compressorTarget', 'fan', 'discharge', 'condensation', 'suction', 'evaporation', 'outerCoil', 'highPressure',
      'lowPressure', 'eev', 'evi'],
    control: ['supply', 'indoor', 'indoorTarget', 'outdoor', 'curve', 'advice', 'correction', 'proportional', 'integral'],
    costs: ['outdoor', 'power', 'cop', 'price', 'cost'],
  };

  const $ = (id) => document.getElementById(id);
  const el = (tag, props = {}, ...children) => {
    const node = Object.assign(document.createElement(tag), props);
    node.append(...children);
    return node;
  };
  const svg = (tag, attributes, text) => {
    const node = document.createElementNS('http://www.w3.org/2000/svg', tag);
    for (const [name, value] of Object.entries(attributes)) node.setAttribute(name, value);
    if (text !== undefined) node.textContent = text;
    return node;
  };
  const colour = (id) => `var(--${SERIES[id][3]})`;
  const options = (id) => SERIES[id][5] ?? {};

  let info = null;
  let texts = null;
  let model = null;
  let zone = null;
  let available = [];
  const state = {
    from: 0, to: 0, on: new Set(), band: true, cursor: null,
  };
  /** The periods before this one, for the button Back; { from, to, isNow } */
  const earlier = [];

  /** The changed settings, the two moments and the comparison: charts-settings.js */
  const settings = window.adlarChartSettings({
    $,
    el,
    data,
    fill: (...args) => fill(...args),
    number: (...args) => number(...args),
    when: (time) => when(time),
    moment: (...args) => moment(...args),
    quantity: (...args) => quantity(...args),
    show: (...args) => show(...args),
    isTotalAvailable: (id) => isTotalAvailable(id),
    choose: (...args) => choose(...args),
    render: () => render(),
    x: (time) => x(time),
    view: () => ({ from: state.from, to: state.to, plot: width - left - right }),
    texts: () => texts,
    model: () => model,
    series: () => available,
    decimals: (id) => SERIES[id][1],
    valueOf: (id, time) => {
      const i = Math.floor((time - model.start) / model.step);
      return i >= 0 && i < model.n ? averageOf(id, i, i + 1) : null;
    },
  });

  // ── Text ─────────────────────────────────────────────────────────────────

  const fill = (text, values) => text.replace(/__(\w+)__/g, (match, name) => values[name] ?? match);
  const minus = (text) => text.replace('-', '−');
  const number = (value, decimals) => {
    if (value === null || value === undefined) return '—';
    const rounded = Number(value.toFixed(decimals)) || 0; // no "-0.0"
    return minus(rounded.toLocaleString(info.language, { minimumFractionDigits: decimals, maximumFractionDigits: decimals }));
  };
  const money = (value, decimals) => (value === null ? '—' : minus(value.toLocaleString(info.language, {
    style: 'currency', currency: 'EUR', minimumFractionDigits: decimals, maximumFractionDigits: decimals,
  })));
  const quantity = (id, value) => {
    const [unit, decimals] = SERIES[id];
    if (value === null) return '—';
    if (unit === 'perKwh' || unit === 'perHour') return `${money(value, decimals)} ${texts.units[unit]}`;
    return `${number(value, decimals)}${unit ? `\u00a0${texts.units[unit] ?? unit}` : ''}`;
  };
  const moment = (time, format) => new Date(time).toLocaleString(info.language, { timeZone: info.timeZone, ...format });
  const CLOCK = { hour: '2-digit', minute: '2-digit' };
  const DATE = { day: 'numeric', month: 'short' };
  const when = (time) => moment(time, { weekday: 'short', ...DATE, ...CLOCK });
  const duration = (ms) => {
    const minutes = Math.round(ms / 60_000);
    return minutes < 60 ? fill(texts.minutes, { n: minutes }) : fill(texts.hours, { n: number(minutes / 60, 0) });
  };

  function message(text) {
    if ($('message').textContent !== text) $('message').textContent = text;
    $('message').hidden = !text;
  }

  // ── Drawing ──────────────────────────────────────────────────────────────

  let width = 0;
  let right = 80;
  let points = [];
  let pointMs = 0;
  let cross = null;
  let brush = null;

  const x = (time) => left + ((time - state.from) / (state.to - state.from)) * (width - left - right);
  const timeAt = (px) => {
    const share = Math.max(0, Math.min(1, (px - left) / (width - left - right)));
    return state.from + share * (state.to - state.from);
  };
  const middle = (point) => x(Math.max(state.from, Math.min(state.to, (point.from + point.to) / 2)));

  function valueTicks(low, high, count) {
    const raw = (high - low) / count;
    const power = 10 ** Math.floor(Math.log10(raw));
    const step = [1, 2, 2.5, 5, 10].map((factor) => factor * power).find((candidate) => candidate >= raw);
    const ticks = [];
    for (let i = Math.ceil(low / step - 1e-9); i * step <= high + step * 1e-6; i++) ticks.push(i * step);
    const decimals = [0, 1, 2, 3, 4].find((digits) => Math.abs(step - Number(step.toFixed(digits))) < step * 1e-6) ?? 4;
    return { ticks, decimals };
  }

  function timeTicks() {
    const most = Math.max(3, Math.floor((width - left - right) / 85));
    const step = [0.25, 0.5, 1, 2, 3, 6, 12, 24, 48, 96, 168].map((hours) => hours * HOUR)
      .find((candidate) => (state.to - state.from) / candidate <= most) ?? 10 * DAY;
    return zone.ticks(state.from, state.to, step).map((time) => ({
      time,
      text: moment(time, step >= DAY || zone.dayStart(time) === time ? DATE : CLOCK),
    }));
  }

  /** The line stops where nothing was measured; a single point gets a dot. */
  function linePath(list) {
    let path = '';
    list.forEach((at, i) => {
      if (!at) return;
      const place = `${at[0].toFixed(1)} ${at[1].toFixed(1)}`;
      path += `${list[i - 1] ? 'L' : 'M'}${place}`;
      if (!list[i - 1] && !list[i + 1]) path += `L${place}`;
    });
    return path;
  }

  function bandPaths(id, y) {
    const paths = [];
    let run = [];
    const finish = () => {
      if (run.length > 1) {
        const upper = run.map((p) => `${middle(p).toFixed(1)} ${y(p.values[id].max).toFixed(1)}`);
        const lower = run.map((p) => `${middle(p).toFixed(1)} ${y(p.values[id].min).toFixed(1)}`).reverse();
        paths.push(`M${[...upper, ...lower].join('L')}Z`);
      }
      run = [];
    };
    for (const point of points) {
      if (point.values[id]) run.push(point);
      else finish();
    }
    finish();
    return paths;
  }

  const hasBand = (id) => state.band && !options(id).point && !options(id).dashed;

  /** One value of a series over these records, or null */
  function averageOf(id, i0, i1) {
    const { point, scale = 1 } = options(id);
    if (point) return point(model, i0, i1);
    const summary = data.summarize(model, id, i0, i1);
    return summary && summary.average * scale;
  }

  function calculatePoints() {
    const plot = width - left - right;
    const i0 = data.indexOf(model, state.from);
    const i1 = data.indexOf(model, state.to);
    const size = POINT_SIZES.find((candidate) => (i1 - i0) / candidate <= plot / 1.6) ?? POINT_SIZES[POINT_SIZES.length - 1];
    // Points at whole hours, so they stay the same when the period moves
    const shift = (model.start / model.step) % size;
    pointMs = size * model.step;
    points = [];
    for (let i = i0 - ((i0 + shift) % size); i < i1; i += size) {
      const a = Math.max(0, i);
      const b = Math.min(model.n, i + size);
      const values = {};
      for (const id of state.on) {
        const { point, scale = 1 } = options(id);
        if (point) {
          const average = averageOf(id, a, b);
          values[id] = average === null ? null : { average };
        } else {
          const summary = data.summarize(model, id, a, b);
          values[id] = summary && Object.fromEntries(Object.entries(summary).map(([part, value]) => [part, value * scale]));
        }
      }
      points.push({ from: model.start + a * model.step, to: model.start + b * model.step, values });
    }
  }

  function scaleOf(ids, fromZero) {
    let low = Infinity;
    let high = -Infinity;
    for (const { values } of points) {
      for (const id of ids) {
        const value = values[id];
        if (!value) continue;
        low = Math.min(low, hasBand(id) ? value.min : value.average);
        high = Math.max(high, hasBand(id) ? value.max : value.average);
      }
    }
    if (!Number.isFinite(low)) return null;
    if (fromZero) {
      low = Math.min(0, low);
      high = Math.max(0, high);
    }
    const margin = (high - low) * 0.06 || 1;
    return {
      low: fromZero && low === 0 ? 0 : low - margin,
      high: fromZero && high === 0 && low < 0 ? 0 : high + margin,
    };
  }

  /** Names at the end of the lines, only where they do not touch each other; the legend has all of them. */
  function endLabels(chart, ids, y) {
    const last = points[points.length - 1];
    const ends = ids.filter((id) => last?.values[id]).map((id) => ({ id, at: y(last.values[id].average) })).sort((a, b) => a.at - b.at);
    if (ends.length < 2) return;
    ends.forEach(({ id, at }, i) => {
      if ((i && at - ends[i - 1].at <= 12) || (i < ends.length - 1 && ends[i + 1].at - at <= 12)) return;
      if (texts.series[id].length > 12) return;
      chart.append(svg('circle', {
        cx: width - right + 5, cy: at, r: 3, fill: colour(id),
      }));
      chart.append(svg('text', { x: width - right + 12, y: at + 4 }, texts.series[id]));
    });
  }

  function addGrid(chart, height, marks, y, decimals) {
    for (const value of marks) {
      const stroke = Math.abs(value) < 1e-9 ? 'var(--zero)' : 'var(--grid)';
      chart.append(svg('line', {
        x1: left, x2: width - right, y1: y(value), y2: y(value), stroke,
      }));
      chart.append(svg('text', { x: left - 6, y: y(value) + 4, 'text-anchor': 'end' }, number(value, decimals)));
    }
  }

  function addTimes(chart, height, ticks) {
    for (const { time, text } of ticks) {
      const at = x(time);
      if (at < left + 8 || at > width - right - 4) continue;
      chart.append(svg('text', { x: at, y: height + 13, 'text-anchor': 'middle' }, text));
    }
  }

  /** The course of a chosen setting: a line with steps */
  function drawSetting(code, isLast, ticks) {
    const height = 74;
    const chart = svg('svg', { height: height + (isLast ? 20 : 0), 'aria-hidden': 'true' });
    const steps = settings.steps(code, state.from, Math.min(state.to, model.now));
    const known = steps.map(({ value }) => value).filter((value) => value !== null);
    if (known.length) {
      const margin = Math.max(1, (Math.max(...known) - Math.min(...known)) * 0.25);
      const low = Math.min(...known) - margin;
      const high = Math.max(...known) + margin;
      const y = (value) => 8 + (height - 14) * (1 - (value - low) / (high - low));
      const { ticks: marks, decimals } = valueTicks(low, high, 3);
      const isWhole = known.every(Number.isInteger);
      addGrid(chart, height, marks.filter((value) => !isWhole || Number.isInteger(value)), y, isWhole ? 0 : decimals);
      let path = '';
      steps.forEach(({ from, to, value }, i) => {
        if (value === null) return;
        const command = i && steps[i - 1].value !== null ? 'L' : 'M';
        path += `${command}${x(from).toFixed(1)} ${y(value).toFixed(1)}L${x(to).toFixed(1)} ${y(value).toFixed(1)}`;
      });
      chart.append(svg('path', {
        d: path, fill: 'none', stroke: 'var(--neutral)', 'stroke-width': 2,
      }));
    } else chart.append(svg('text', { x: left, y: height / 2 }, texts.notMeasured));
    if (isLast) addTimes(chart, height, ticks);
    const unit = settings.unit(code);
    return el('div', { className: 'panel' }, el('h3', { textContent: `${settings.fullName(code)}${unit ? ` (${unit})` : ''}` }), chart);
  }

  function drawPanel([panel, height, fromZero], isLast, ticks) {
    const ids = Object.keys(SERIES).filter((id) => SERIES[id][2] === panel && state.on.has(id));
    const top = 8;
    const plot = height - top - 6;
    const chart = svg('svg', { height: height + (isLast ? 20 : 0), 'aria-hidden': 'true' });
    const scale = scaleOf(ids, fromZero);
    if (scale) {
      const y = (value) => top + plot - ((value - scale.low) / (scale.high - scale.low)) * plot;
      const { ticks: marks, decimals } = valueTicks(scale.low, scale.high, height > 150 ? 5 : 3);
      addGrid(chart, height, marks, y, decimals);
      for (const id of ids.filter(hasBand)) {
        for (const d of bandPaths(id, y)) chart.append(svg('path', { d, fill: colour(id), 'fill-opacity': 0.16 }));
      }
      for (const id of ids) {
        chart.append(svg('path', {
          d: linePath(points.map((point) => (point.values[id] ? [middle(point), y(point.values[id].average)] : null))),
          fill: 'none',
          stroke: colour(id),
          'stroke-width': points.length > 260 ? 1.5 : 2,
          'stroke-linejoin': 'round',
          'stroke-linecap': 'round',
          ...(options(id).dashed ? { 'stroke-dasharray': '5 5', 'stroke-width': 1.5 } : {}),
        }));
      }
      if (right > 40) endLabels(chart, ids, y);
    } else {
      chart.append(svg('text', { x: left, y: height / 2 }, texts.notMeasured));
    }
    if (isLast) addTimes(chart, height, ticks);
    const isAlone = panel === 'frequency' && SERIES.fan[2] !== panel;
    const title = el('h3', { textContent: texts.panels[isAlone ? 'compressor' : panel] });
    // One line in a panel for several series needs its name as well
    if (Object.values(SERIES).filter((series) => series[2] === panel).length > 1) {
      title.append(el('span', { className: 'legend' }, ...ids.map((id) => el('span', {}, key(id), texts.series[id]))));
    }
    return el('div', { className: 'panel' }, title, chart);
  }

  function key(id) {
    const line = el('i', { className: options(id).dashed ? 'key dashed' : 'key' });
    line.style.setProperty('--c', colour(id));
    return line;
  }

  function render() {
    const stack = $('stack');
    hideTip();
    width = stack.clientWidth;
    if (!model || !width) return;
    const narrow = width < 600;
    right = narrow ? 8 : 84;
    calculatePoints();
    const ticks = timeTicks();
    const panels = PANELS.filter(([panel]) => [...state.on].some((id) => SERIES[id][2] === panel));
    cross = el('div', { className: 'cross' });
    brush = el('div', { className: 'brush' });
    const chosen = settings.chosen();
    const count = panels.length + chosen.length;
    stack.replaceChildren(
      ...panels.map((panel, i) => drawPanel(panel, i === count - 1, ticks)),
      ...chosen.map((code, i) => drawSetting(code, panels.length + i === count - 1, ticks)),
      cross,
      brush,
    );
    settings.decorate(stack);
    if (!panels.length) stack.append(el('p', { className: 'hint', textContent: texts.messages.noSeries }));

    const resolution = fill(texts.resolution, { duration: duration(pointMs) });
    $('range').textContent = `${when(state.from)} – ${when(state.to)} · ${resolution}`;
    const span = state.to - state.from;
    [...$('periods').children].forEach((button, i) => {
      button.setAttribute('aria-pressed', String(Math.abs(span - PERIODS[i]) < model.step));
    });
    const active = Object.keys(VIEWS).find((view) => {
      const ids = viewSeries(view);
      return ids.length === state.on.size && ids.every((id) => state.on.has(id));
    });
    [...$('views').children].forEach((button) => button.setAttribute('aria-pressed', String(button.dataset.view === active)));
    document.querySelectorAll('#series button').forEach((button) => {
      button.setAttribute('aria-pressed', String(state.on.has(button.dataset.series)));
    });
    $('note').textContent = texts.notes[active === 'refrigerant' && available.includes('highPressure') ? 'pressure' : active] ?? '';
    $('note').hidden = !$('note').textContent;
    $('previous').disabled = state.from <= model.start;
    $('next').disabled = state.to >= model.end;
    $('zoom-out').disabled = state.from <= model.start && state.to >= model.end;
    renderTotals();
  }

  // ── Totals and days ──────────────────────────────────────────────────────

  const percentage = (part) => `${number(Math.floor(part * 1000 + 1e-6) / 10, part >= 1 ? 0 : 1)}\u00a0%`;
  const TOTALS = {
    heat: (value) => `${number(value, 1)}\u00a0kWh`,
    energy: (value) => `${number(value, 1)}\u00a0kWh`,
    cop: (value) => number(value, 2),
    cost: (value) => money(value, 2),
    price: (value) => money(value, 3),
    starts: (value) => number(value, 0),
    runtime: (value) => fill(texts.hours, { n: number(value, 1) }),
    defrosting: (value) => (value < 2 ? fill(texts.minutes, { n: number(value * 60, 0) }) : fill(texts.hours, { n: number(value, 1) })),
    outdoor: (value) => `${number(value, 1)}\u00a0°C`,
    measured: percentage,
  };
  const show = (id, value) => (value === null ? '—' : TOTALS[id](value));

  function renderTotals() {
    const totals = data.period(model, state.from, state.to);
    const measured = Object.keys(TOTALS).filter((id) => isTotalAvailable(id));
    $('totals').replaceChildren(...measured.map((id) => el(
      'div', {}, el('dt', { textContent: texts.totals[id] }), el('dd', { textContent: show(id, totals[id]) }),
    )));
  }

  function isTotalAvailable(id) {
    if (id === 'measured') return true;
    if (id === 'outdoor' || id === 'defrosting') return data.hasValue(model, id);
    if (id === 'cop') return data.hasTotal(model, 'heat') && data.hasTotal(model, 'energy');
    return data.hasTotal(model, id === 'price' ? 'cost' : id);
  }

  function renderDays() {
    const ids = ['outdoor', 'heat', 'energy', 'cop', 'cost', 'starts', 'runtime', 'measured'].filter(isTotalAvailable);
    const head = el('tr', {}, ...['day', ...ids].map((id) => (
      el('th', { scope: 'col', textContent: id === 'day' ? texts.days.day : texts.totals[id] })
    )));
    const rows = data.days(model, zone).map((day) => {
      const open = el('button', {
        type: 'button',
        textContent: moment(day.start, { weekday: 'short', ...DATE }),
        onclick: () => {
          choose(Math.max(day.start, model.start), Math.min(day.end, model.end));
          $('stack').scrollIntoView({ block: 'nearest', behavior: 'smooth' });
        },
      });
      return el('tr', {}, el('td', {}, open), ...ids.map((id) => el('td', { textContent: show(id, day[id]) })));
    });
    $('days').replaceChildren(el('thead', {}, head), el('tbody', {}, ...rows));
  }

  // ── Tooltip ──────────────────────────────────────────────────────────────

  function hideTip() {
    $('tip').style.display = 'none';
    if (cross) cross.style.display = 'none';
  }

  function showTip(time, clientX, clientY) {
    const point = points.find((candidate) => time < candidate.to) ?? points[points.length - 1];
    if (!point || (!state.on.size && !settings.chosen().length)) return;
    state.cursor = (point.from + point.to) / 2;
    cross.style.left = `${middle(point)}px`;
    cross.style.display = 'block';

    const tip = $('tip');
    const sameDay = zone.dayStart(point.from) === zone.dayStart(point.to - 1);
    const end = moment(point.to, sameDay ? CLOCK : { ...DATE, ...CLOCK });
    tip.replaceChildren(el('p', { textContent: `${when(point.from)} – ${end}` }));
    const measured = [...state.on].filter((id) => point.values[id]);
    if (!measured.length) tip.append(el('div', { textContent: texts.notMeasured }));
    for (const id of Object.keys(SERIES).filter((candidate) => measured.includes(candidate))) {
      const { min, average, max } = point.values[id];
      const decimals = SERIES[id][1];
      const range = hasBand(id) && number(min, decimals) !== number(max, decimals)
        ? ` (${fill(texts.range, { low: number(min, decimals), high: number(max, decimals) })})` : '';
      tip.append(el(
        'div', {}, key(id), el('b', { textContent: quantity(id, average) }), el('span', { textContent: `${texts.series[id]}${range}` }),
      ));
    }
    for (const [value, name] of settings.tipLines(point.from, point.to)) {
      const line = el('i', { className: 'key' });
      line.style.setProperty('--c', 'var(--neutral)');
      tip.append(el('div', {}, line, el('b', { textContent: value }), el('span', { textContent: name })));
    }
    tip.style.display = 'block';
    const box = tip.getBoundingClientRect();
    const beside = clientX + 18 + box.width > window.innerWidth ? clientX - box.width - 18 : clientX + 18;
    tip.style.left = `${Math.max(6, Math.min(beside, window.innerWidth - box.width - 6))}px`;
    tip.style.top = `${Math.max(6, Math.min(window.innerHeight - box.height - 6, clientY - box.height / 2))}px`;
  }

  // ── Period, view and series ──────────────────────────────────────────────

  /** Shows this period, within the 31 days and at least one hour long. */
  function zoom(from, to) {
    const { start, end, step } = model;
    const span = Math.round(Math.min(end - start, Math.max(HOUR, to - from)) / step) * step;
    const wanted = Math.round(((from + to - span) / 2 - start) / step) * step + start;
    state.from = Math.max(start, Math.min(end - span, wanted));
    state.to = state.from + span;
    render();
  }

  /** A period that the user chooses; Back returns to the one before it. */
  function choose(from, to) {
    const before = { from: state.from, to: state.to, isNow: state.to >= model.end };
    zoom(from, to);
    if (state.from === before.from && state.to === before.to) return;
    earlier.push(before);
    if (earlier.length > MAX_EARLIER) earlier.shift();
    $('back').disabled = false;
  }

  function goBack() {
    const before = earlier.pop();
    if (!before) return;
    $('back').disabled = !earlier.length;
    // A period that ended now ends now again
    const moved = before.isNow ? model.end - before.to : 0;
    zoom(before.from + moved, before.to + moved);
  }

  const isAvailable = (id) => {
    const { total } = options(id);
    if (id === 'cop') return data.hasTotal(model, 'heat') && data.hasTotal(model, 'energy');
    return total ? data.hasTotal(model, total) : data.hasValue(model, id);
  };
  const viewSeries = (view) => VIEWS[view].filter((id) => available.includes(id));

  /** Only series that this heat pump has delivered in the last 31 days can be chosen. */
  function buildChoices() {
    const found = Object.keys(SERIES).filter(isAvailable);
    if (found.join() === available.join()) return;
    const previousView = Object.keys(VIEWS).find((view) => viewSeries(view).join() === [...state.on].join());
    const first = !available.length;
    available = found;
    if (first || previousView) state.on = new Set(viewSeries(previousView ?? 'overview'));

    const views = Object.keys(VIEWS).filter((view) => available.some((id) => SERIES[id][4] === view));
    $('views').replaceChildren(...views.map((view) => {
      const button = el('button', {
        type: 'button',
        textContent: texts.views[view],
        onclick: () => {
          state.on = new Set(viewSeries(view));
          render();
        },
      });
      button.dataset.view = view;
      return button;
    }));
    $('series').replaceChildren(...views.map((group) => el(
      'div', { className: 'group' }, el('strong', { textContent: texts.views[group] }),
      ...available.filter((id) => SERIES[id][4] === group).map((id) => {
        const button = el('button', {
          type: 'button',
          onclick: () => {
            if (!state.on.delete(id)) state.on.add(id);
            render();
          },
        }, key(id), texts.series[id]);
        button.dataset.series = id;
        return button;
      }),
    )));
  }

  function saveCsv() {
    const columns = available.filter((id) => !options(id).point).map((id) => {
      const [unit] = SERIES[id];
      const names = { perKwh: `€ ${texts.units.perKwh}`, steps: texts.units.steps, rpm: texts.units.rpm };
      return {
        id, name: `${texts.series[id]} (${names[unit] ?? unit})`, scale: options(id).scale, decimals: CSV_DECIMALS[id] ?? 2,
      };
    });
    const content = data.csv(model, zone, state.from, state.to, columns, texts.csv, info.language !== 'en', settings.columns());
    const link = el('a', {
      href: URL.createObjectURL(new Blob([content], { type: 'text/csv;charset=utf-8' })),
      download: `adlar-${zone.stamp(state.from).replace(' ', '-').replace(':', '')}.csv`,
    });
    link.click();
    window.setTimeout(() => URL.revokeObjectURL(link.href), 10_000);
  }

  function addControls() {
    const { controls } = texts;
    document.documentElement.lang = info.language;
    document.title = texts.title;
    $('title').textContent = texts.title;
    $('periods').setAttribute('aria-label', controls.period);
    $('views').setAttribute('aria-label', controls.view);
    $('periods').append(...PERIODS.map((span, i) => el('button', {
      type: 'button', textContent: texts.periods[i], onclick: () => choose(state.to - span, state.to),
    })));
    const shift = (part) => choose(state.from + (state.to - state.from) * part, state.to + (state.to - state.from) * part);
    $('previous').setAttribute('aria-label', controls.previous);
    $('previous').onclick = () => shift(-0.5);
    $('next').setAttribute('aria-label', controls.next);
    $('next').onclick = () => shift(0.5);
    $('zoom-out').textContent = controls.zoomOut;
    $('zoom-out').onclick = () => {
      const half = (state.to - state.from) / 2;
      choose(state.from - half, state.to + half);
    };
    $('back').textContent = controls.back;
    $('back').onclick = goBack;
    $('csv').textContent = controls.csv;
    $('csv').onclick = saveCsv;
    $('choose').textContent = controls.choose;
    $('band-label').textContent = controls.band;
    $('band').onchange = () => {
      state.band = $('band').checked;
      render();
    };
    $('hint').textContent = texts.hint;
    $('stack').setAttribute('aria-label', texts.chartLabel);
    $('totals-title').textContent = texts.totals.title;
    $('days-title').textContent = texts.days.title;
    $('days-hint').textContent = texts.days.hint;
    for (const link of document.querySelectorAll('nav a')) {
      link.textContent = info.navigation?.[link.getAttribute('href')] ?? link.textContent;
    }
    $('device').onchange = () => {
      window.location.search = `?device=${encodeURIComponent($('device').value)}`;
    };
    settings.addControls();
  }

  function addPointer() {
    const stack = $('stack');
    let dragFrom = null;
    const position = (event) => event.clientX - stack.getBoundingClientRect().left;
    const isMarker = (event) => Boolean(event.target?.closest?.('button'));
    const inPlot = (px) => px >= left && px <= width - right;
    stack.addEventListener('pointerdown', (event) => {
      if (event.button || isMarker(event)) return;
      dragFrom = position(event);
      stack.setPointerCapture(event.pointerId);
    });
    stack.addEventListener('pointermove', (event) => {
      const at = position(event);
      if (dragFrom === null && isMarker(event)) {
        hideTip();
        return;
      }
      if (dragFrom !== null && Math.abs(at - dragFrom) > 6) {
        hideTip();
        const a = Math.max(left, Math.min(dragFrom, at));
        const b = Math.min(width - right, Math.max(dragFrom, at));
        Object.assign(brush.style, { display: 'block', left: `${a}px`, width: `${Math.max(0, b - a)}px` });
      } else if (inPlot(at)) showTip(timeAt(at), event.clientX, event.clientY);
      else hideTip();
    });
    stack.addEventListener('pointerup', (event) => {
      if (dragFrom === null) return;
      const from = dragFrom;
      const at = position(event);
      dragFrom = null;
      brush.style.display = 'none';
      if (Math.abs(at - from) > 6) choose(timeAt(Math.min(from, at)), timeAt(Math.max(from, at)));
      else if (inPlot(at)) {
        const time = timeAt(at);
        settings.pin(time);
        showTip(time, event.clientX, event.clientY);
      }
    });
    stack.addEventListener('pointercancel', () => {
      dragFrom = null;
      brush.style.display = 'none';
      hideTip();
    });
    // After a tap the values stay until the next one
    stack.addEventListener('pointerleave', (event) => {
      if (dragFrom === null && event.pointerType !== 'touch') hideTip();
    });
    document.addEventListener('pointerdown', (event) => {
      if (!stack.contains(event.target)) hideTip();
    });
    window.addEventListener('scroll', hideTip, { passive: true });
    stack.addEventListener('blur', hideTip);
    stack.addEventListener('keydown', (event) => {
      if (event.target !== stack) return; // a marker of a changed setting
      if (event.key === 'Escape') hideTip();
      if (/^[ab]$/i.test(event.key) && state.cursor !== null && !event.metaKey && !event.ctrlKey) {
        settings.pin(state.cursor, event.key.toUpperCase());
      }
      if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
      event.preventDefault();
      const move = (event.key === 'ArrowLeft' ? -1 : 1) * pointMs * (event.shiftKey ? 10 : 1);
      const current = state.cursor ?? (state.from + state.to) / 2;
      const time = Math.max(state.from, Math.min(state.to - 1, current + move));
      const box = stack.getBoundingClientRect();
      showTip(time, box.left + x(time), Math.max(120, box.top + 150));
    });
    let drawn = 0;
    new window.ResizeObserver(() => {
      if (stack.clientWidth === drawn) return;
      drawn = stack.clientWidth;
      render();
    }).observe(stack);
    return () => dragFrom !== null;
  }

  // ── Loading ──────────────────────────────────────────────────────────────

  let isDragging = () => false;
  let loadedSlot = null;
  // Live monitoring of Tuya has a choice of language, and may have several heat pumps
  const query = new window.URLSearchParams();
  const device = new window.URLSearchParams(window.location.search).get('device');
  const language = window.localStorage.getItem('tuya-dashboard-language');
  if (device) query.set('device', device);
  if (language) query.set('language', language);
  const api = (path) => (String(query) ? `${path}?${query}` : path);

  function showDevices() {
    const { devices = [] } = info;
    if (info.device) query.set('device', info.device); // the same one from now on
    if ($('device').children.length === devices.length && devices.every(({ id }, i) => $('device').children[i].value === id)) return;
    $('device-choice').hidden = devices.every(({ id }) => id === info.device); // also shown when the chosen one is gone
    $('device-label').textContent = texts.controls.device;
    $('device').replaceChildren(...devices.map(({ id, name }) => el('option', { value: id, textContent: name })));
    $('device').value = info.device;
  }

  /** The bar at the top shows the connection of the heat pump of these charts. */
  function watchConnection() {
    window.adlarPageBar.showTexts(); // in the language of the page
    if (!info.devices) window.adlarPageBar.watch('/api/snapshot');
    else if (info.devices.some(({ id }) => id === info.device)) {
      window.adlarPageBar.watch(`/api/devices/${encodeURIComponent(info.device)}/snapshot`);
    } else window.adlarPageBar.watch(null);
  }

  /** The recorded settings; the charts do without them when they can not be read. */
  async function loadSettings() {
    const answer = await fetch(api('/api/history/settings'));
    return answer.ok ? answer.json() : null;
  }

  /** A change shows up within a minute, also when there is no new point yet. */
  function refreshSettings() {
    loadSettings().then((overview) => {
      if (!model || !overview || isDragging() || !settings.update(overview)) return;
      render();
      settings.showAll();
    }).catch(() => {}); // the next attempt follows
  }

  async function load() {
    const answer = await fetch(api('/api/history/info'));
    if (!answer.ok) throw new Error(String(answer.status));
    const previous = info;
    info = await answer.json();
    if (!previous) {
      texts = info.texts;
      message(texts.loading);
      if (info.fanUnit === 'rpm') SERIES.fan.splice(0, 3, 'rpm', 0, 'fan');
      addControls();
      isDragging = addPointer();
    }
    texts = info.texts;
    if (info.devices) showDevices();
    watchConnection();
    if (previous?.timeZone !== info.timeZone) zone = data.createZone(info.timeZone);
    if (!info.connected || !info.recording) {
      model = null;
      loadedSlot = null;
      $('main').hidden = true;
      message(info.connected ? texts.messages.off : texts.messages.empty);
      return;
    }

    const file = await fetch(api('/api/history'));
    if (!file.ok) throw new Error(String(file.status));
    const next = data.parse(await file.arrayBuffer(), info, Number(file.headers.get('x-adlar-time')));
    const overview = await loadSettings().catch(() => null);
    if (isDragging()) return;
    if (overview) settings.update(overview);
    // A period that ends now keeps moving along; another one stays where it is
    const following = !model || state.to >= model.end;
    // A recording that has just started fills only a small part of 24 hours
    const isShort = next.first !== null && next.end - next.first <= PERIODS[0];
    const span = model ? state.to - state.from : (isShort && PERIODS[0]) || DAY;
    model = next;
    loadedSlot = model.end;
    message(model.first === null ? texts.messages.empty : '');
    $('main').hidden = model.first === null;
    if (model.first === null) return;
    $('subtitle').textContent = `${fill(texts.subtitle, { name: info.name })} ${fill(texts.since, {
      time: moment(model.first, { ...DATE, year: 'numeric', ...CLOCK }),
    })}`;
    buildChoices();
    renderDays();
    zoom(following ? model.end - span : state.from, following ? model.end : state.to);
    settings.showAll();
  }

  function refresh() {
    load().catch(() => {
      if (!texts) return; // the page has no texts yet; the next attempt follows
      message(model ? fill(texts.messages.stale, { time: when(model.now) }) : texts.messages.failed);
    });
  }

  refresh();
  window.setInterval(() => {
    // A new point every 5 minutes; without an answer, or without values, try again every minute
    const due = !loadedSlot || !$('message').hidden || Date.now() >= loadedSlot;
    if (document.hidden || isDragging()) return;
    if (due) refresh();
    else refreshSettings();
  }, REFRESH_MS);
})();
