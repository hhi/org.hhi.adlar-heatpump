/* global window, document */
/* eslint-disable no-use-before-define -- the tables and the controls refer to each other. */

'use strict';

/**
 * Page with charts: all settings, the changed ones, comparing two moments, and the period before and after a change
 * (v3.20.0, ADR-073). charts.js draws the charts and gives the functions in `page`; this part only reads as well.
 */
window.adlarChartSettings = (page) => {
  const {
    $, el, data, fill, number, when, moment,
  } = page;
  const HOUR = 3_600_000;
  const DAY = 24 * HOUR;
  const MARKER_WIDTH = 50;
  const MAX_CHOSEN = 4;
  const ROWS = 100;
  const MAX_LINES = 200;
  /** On a telephone only the first group of the list is open */
  const NARROW = 600;
  /** Below this part of the time, totals are clearly too low */
  const ALMOST_ALL = 0.95;
  const EFFECT_ROWS = [
    'outdoor', 'cop', 'energy', 'heat', 'cost', 'price', 'starts', 'runtime', 'frequency', 'supply', 'defrosting', 'measured',
  ];

  let overview = null;
  let received = '';
  const pins = { A: null, B: null };
  let nextPin = 'A';
  /** The change that is compared, by its key */
  let selected = null;
  let chosen = [];
  let withAutomatic = false;
  let withEqual = false;
  let rows = ROWS;
  /** The groups of the list that the user opened or closed */
  const openGroups = new Map();
  /** What the list shows now: the same content is not built again */
  let listed = '';
  let items = new Map();

  const texts = () => page.texts().settings;
  const keyOf = (change) => `${change.time} ${change.code}`;
  const settingOf = (code) => overview.settings.find((setting) => setting.code === code);
  const valueAt = (code, time) => (overview ? data.settingAt(overview, code, time) : null);

  // ── Text ─────────────────────────────────────────────────────────────────

  const name = (code) => texts().names[code] ?? code;
  /** P57 or L29; other settings only have an address */
  const hasNumber = (code) => /^[PL]\d/.test(code);
  /** With the text of the marker, so that one finds the row of a button */
  const fullName = (code) => `${code} · ${name(code)}`;
  const shortName = (code) => (hasNumber(code) ? code : name(code));
  const plainValue = (value) => number(value, Number.isInteger(value) ? 0 : 1);
  function valueText(code, value) {
    if (value === null) return '—';
    const { unit, options, isText } = settingOf(code) ?? {};
    const meaning = texts().options[options]?.[value];
    if (meaning && isText) return meaning;
    return meaning ? `${meaning} (${value})` : `${plainValue(value)}${unit ? `\u00a0${unit}` : ''}`;
  }
  const originText = (origin) => texts().origins[origin] ?? texts().origins.unknown;
  const describe = (change) => fill(texts().changes.marker, {
    time: when(change.time), setting: fullName(change.code), from: valueText(change.code, change.from), to: valueText(change.code, change.to),
  });
  const duration = (ms) => {
    if (ms === DAY) return texts().effect.day;
    return ms % DAY ? fill(page.texts().hours, { n: number(ms / HOUR, 0) }) : fill(texts().effect.days, { n: ms / DAY });
  };

  /** With settings chosen: all their changes. Otherwise everything that is not adjusted all day. */
  function shownChanges() {
    if (!overview) return [];
    return overview.changes.filter((change) => (
      chosen.length ? chosen.includes(change.code) : withAutomatic || !data.isAutomatic(overview, change)));
  }

  // ── In the chart ─────────────────────────────────────────────────────────

  function select(change) {
    selected = keyOf(change);
    page.render();
    showEffect();
    showChanges();
  }

  function openGroup(group) {
    const { from, to, plot } = page.view();
    const first = group[0].time;
    const last = group[group.length - 1].time;
    const span = last - first;
    const zoomed = Math.max(HOUR, span * 1.4);
    if (group.length > 1 && zoomed < to - from && (span / zoomed) * plot >= MARKER_WIDTH) {
      page.choose(first - (zoomed - span) / 2, last + (zoomed - span) / 2);
      return;
    }
    // Zooming in does not separate them: every click takes the next one
    const current = group.findIndex((change) => keyOf(change) === selected);
    select(group[(current + 1) % group.length]);
    $('effect').scrollIntoView({ block: 'nearest', behavior: 'smooth' });
  }

  /** The markers above the charts and the vertical lines of the changes and of A and B. */
  function decorate(stack) {
    const { from, to } = page.view();
    const changes = shownChanges();
    const visible = changes.filter(({ time }) => time >= from && time <= to);
    const line = (time, className, ...content) => {
      const mark = el('div', { className }, ...content);
      mark.style.left = `${page.x(time)}px`;
      stack.append(mark);
    };
    if (changes.length) {
      const groups = [];
      for (const change of visible) {
        const group = groups[groups.length - 1];
        if (group && page.x(change.time) - page.x(group[0].time) < MARKER_WIDTH) group.push(change);
        else groups.push([change]);
      }
      stack.prepend(el('div', { className: 'lane' }, ...groups.map((group) => {
        const isSelected = group.some((change) => keyOf(change) === selected);
        const label = group.slice(0, 8).map(describe).join('\n');
        const button = el('button', {
          type: 'button',
          className: isSelected ? 'marker selected' : 'marker',
          textContent: group.length > 1 ? `${group.length}×` : group[0].code,
          title: label,
          onclick: () => openGroup(group),
        });
        button.setAttribute('aria-label', label);
        const middle = (page.x(group[0].time) + page.x(group[group.length - 1].time)) / 2;
        button.style.left = `${middle}px`;
        return button;
      })));
      visible.slice(-MAX_LINES).forEach((change) => line(change.time, keyOf(change) === selected ? 'line selected' : 'line'));
    }
    for (const [pin, time] of Object.entries(pins)) {
      if (time !== null && time >= from && time <= to) line(time, 'line pin', el('b', { textContent: pin }));
    }
  }

  /** The chosen settings and the changes in one point of the chart, for the tooltip. */
  function tipLines(from, to) {
    const changes = shownChanges().filter(({ time }) => time >= from && time < to);
    return [
      ...chosen.map((code) => [valueText(code, valueAt(code, to - 1)), shortName(code)]),
      ...changes.slice(0, 4).map((change) => [
        `${valueText(change.code, change.from)} → ${valueText(change.code, change.to)}`, shortName(change.code),
      ]),
    ];
  }

  /** The values of a chosen setting as steps: { from, to, value }, null where it was not known. */
  function steps(code, from, to) {
    let at = Math.min(to, Math.max(from, settingOf(code).since));
    const list = at > from ? [{ from, to: at, value: null }] : [];
    for (const change of overview.changes) {
      if (change.code !== code || change.time <= at || change.time > to) continue;
      list.push({ from: at, to: change.time, value: valueAt(code, at) });
      at = change.time;
    }
    list.push({ from: at, to, value: valueAt(code, at) });
    return list;
  }

  function pin(time, which = nextPin) {
    const { start, step, n } = page.model();
    pins[which] = start + Math.min(n - 1, Math.max(0, Math.floor((time - start) / step))) * step;
    nextPin = which === 'A' ? 'B' : 'A';
    page.render();
    showMoments();
  }

  // ── Tables ───────────────────────────────────────────────────────────────

  const cell = (text, className = '') => el('td', { textContent: text, className });
  const heading = (text) => el('th', { scope: 'col', textContent: text });
  const table = (head, body) => el('table', {}, el('thead', {}, el('tr', {}, ...head.map(heading))), el('tbody', {}, ...body));
  const hint = (text, className = 'hint') => el('p', { className, textContent: text });

  function difference(a, b, decimals) {
    if (a === null || b === null) return '';
    // Of the values as they are shown, so the row adds up
    const value = Number((Number(b.toFixed(decimals)) - Number(a.toFixed(decimals))).toFixed(decimals));
    return value ? `${value > 0 ? '+' : ''}${number(value, decimals)}` : '';
  }

  function settingRows() {
    const { A, B } = pins;
    const known = overview?.settings ?? [];
    const { step } = page.model();
    const list = known.map(({ code, options }) => {
      // A moment is a record of 5 minutes: the setting at the end of it, as in the tooltip and the CSV
      const [a, b] = [A, B].map((time) => (time === null ? null : valueAt(code, time + step - 1)));
      const differs = a !== null && b !== null && a !== b;
      const decimals = Number.isInteger(a) && Number.isInteger(b) ? 0 : 1;
      return {
        code, a, b, differs, text: differs && options ? texts().moments.other : difference(a, b, decimals),
      };
    }).filter(({ code, differs }) => withEqual || differs || chosen.includes(code));
    if (!list.length) {
      const text = A !== null && B !== null ? texts().moments.equal : texts().moments.needB;
      return [el('tr', {}, el('td', { className: 'wide', colSpan: 4, textContent: text }))];
    }
    return list.map(({
      code, a, b, differs, text,
    }) => el(
      'tr', { className: differs ? 'differs' : '' }, cell(fullName(code), 'wide'),
      cell(A === null ? '' : valueText(code, a)), cell(B === null ? '' : valueText(code, b)), cell(text),
    ));
  }

  function showMoments() {
    const { A, B } = pins;
    const words = texts().moments;
    $('clear-moments').hidden = A === null && B === null;
    if (A === null && B === null) {
      $('moments').replaceChildren(hint(words.empty));
      return;
    }
    const at = (time) => (time === null ? '' : ` · ${moment(time, {
      day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit',
    })}`);
    const group = (text) => el('tr', { className: 'section' }, el('th', { colSpan: 4, scope: 'colgroup', textContent: text }));
    const measured = page.series().map((id) => {
      const [a, b] = [A, B].map((time) => (time === null ? null : page.valueOf(id, time)));
      return el(
        'tr', {}, cell(page.texts().series[id]), cell(A === null ? '' : page.quantity(id, a)),
        cell(B === null ? '' : page.quantity(id, b)), cell(difference(a, b, page.decimals(id))),
      );
    });
    const body = [group(words.measured), ...measured];
    const total = overview?.settings.length ?? 0;
    if (total) body.push(group(words.settings), ...settingRows());
    $('moments').replaceChildren(el('div', { className: 'scroll' }, table(['', `A${at(A)}`, `B${at(B)}`, words.difference], body)));
    if (total) {
      $('moments').append(el('button', {
        type: 'button',
        textContent: withEqual ? words.showChanged : fill(words.showAll, { n: total }),
        onclick: () => {
          withEqual = !withEqual;
          showMoments();
        },
      }));
    }
  }

  function showEffect() {
    const words = texts().effect;
    const change = overview?.changes.find((candidate) => keyOf(candidate) === selected);
    if (!change) {
      $('effect').replaceChildren(el('h2', { textContent: words.title }), hint(words.empty));
      return;
    }
    const content = [
      el('h2', { textContent: words.title }),
      el('p', { className: 'chosen', textContent: `${fullName(change.code)}: ${valueText(change.code, change.from)} → ${valueText(change.code, change.to)}` }),
      hint(`${when(change.time)} · ${originText(change.origin)}`),
    ];
    const result = data.beforeAfter(page.model(), change.time);
    if (!result) {
      $('effect').replaceChildren(...content, hint(words.tooShort));
      return;
    }
    const { span, before, after } = result;
    const running = { frequency: ['compressor', words.frequency], supply: ['supply', words.supply] };
    const body = EFFECT_ROWS.filter((id) => (running[id] ? after[id] !== null || before[id] !== null : page.isTotalAvailable(id))).map((id) => {
      const [series, label] = running[id] ?? [null, page.texts().totals[id]];
      const text = (value) => (series ? page.quantity(series, value) : page.show(id, value));
      return el('tr', {}, cell(label, 'wide'), cell(text(before[id])), cell(text(after[id])));
    });
    content.push(el('div', { className: 'scroll' }, table(
      ['', fill(words.before, { span: duration(span) }), fill(words.after, { span: duration(span) })], body,
    )));
    const weather = before.outdoor === null || after.outdoor === null ? 0 : Math.abs(after.outdoor - before.outdoor);
    if (weather >= 1) content.push(hint(fill(words.weather, { difference: `${number(weather, 1)}\u00a0°C` }), 'hint notice'));
    const also = overview.changes.filter((other) => (
      keyOf(other) !== selected && Math.abs(other.time - change.time) <= span && !data.isAutomatic(overview, other)));
    if (also.length) {
      const names = [...new Set(also.map(({ code }) => shortName(code)))].join(', ');
      content.push(hint(fill(words.also, { settings: names }), 'hint notice'));
    }
    if (Math.min(before.measured, after.measured) < ALMOST_ALL) content.push(hint(words.gaps, 'hint notice'));
    $('effect').replaceChildren(...content);
  }

  function showChanges() {
    const words = texts().changes;
    const known = overview?.settings ?? [];
    const automatic = overview ? overview.changes.filter((change) => data.isAutomatic(overview, change)).length : 0;
    $('automatic-choice').hidden = !automatic || chosen.length > 0;
    $('automatic-label').textContent = fill(words.automatic, { n: number(automatic, 0) });

    const list = shownChanges().reverse();
    if (!list.length) {
      const since = known.length ? Math.max(page.model().start, Math.min(...known.map((setting) => setting.since))) : 0;
      const text = chosen.length ? words.noneChosen : words.none;
      $('changes').replaceChildren(hint(known.length ? fill(text, { time: when(since) }) : words.unknown));
      return;
    }
    const body = list.slice(0, rows).map((change) => {
      const open = el('button', {
        type: 'button',
        textContent: when(change.time),
        onclick: () => {
          selected = keyOf(change);
          page.choose(change.time - 3 * DAY, change.time + 3 * DAY);
          select(change);
          $('effect').scrollIntoView({ block: 'nearest', behavior: 'smooth' });
        },
      });
      return el(
        'tr', { className: keyOf(change) === selected ? 'selected' : '' }, el('td', {}, open), cell(fullName(change.code), 'wide'),
        cell(`${valueText(change.code, change.from)} → ${valueText(change.code, change.to)}`, settingOf(change.code).options ? 'wide' : ''), cell(originText(change.origin), 'wide'),
      );
    });
    $('changes').replaceChildren(table([words.time, words.setting, words.change, words.origin], body));
    if (list.length > rows) {
      $('changes').append(el('button', {
        type: 'button',
        textContent: fill(words.more, { n: Math.min(ROWS, list.length - rows) }),
        onclick: () => {
          rows += ROWS;
          showChanges();
        },
      }));
    }
  }

  // ── Choosing settings ────────────────────────────────────────────────────

  function toggle(code) {
    if (chosen.includes(code)) chosen = chosen.filter((other) => other !== code);
    else if (chosen.length < MAX_CHOSEN) chosen = [...chosen, code];
    else return;
    rows = ROWS;
    showChosen();
    page.render();
    showChanges();
    showMoments();
  }

  /** The focus stays on the button or the group it is on, or goes to the next one when that is gone. */
  function replace(place, children) {
    const stops = () => [...place.querySelectorAll('button, summary')];
    const before = stops();
    const at = before.indexOf(document.activeElement);
    place.replaceChildren(...children);
    if (at < 0) return;
    const after = stops();
    const stop = after.find(({ key }) => key === before[at].key) ?? after[Math.min(at, after.length - 1)];
    stop?.focus({ preventScroll: true });
  }

  function showChosen() {
    const words = texts().search;
    const buttons = () => chosen.map((code) => {
      const button = el('button', {
        type: 'button', key: code, textContent: `${shortName(code)} ×`, onclick: () => toggle(code),
      });
      button.setAttribute('aria-label', fill(words.remove, { setting: fullName(code) }));
      return button;
    });
    replace($('chosen'), buttons());
    replace($('picked'), [...buttons(), ...(chosen.length ? [el('button', {
      type: 'button', key: 'up', className: 'up', textContent: words.show, onclick: () => $('stack').scrollIntoView({ block: 'end', behavior: 'smooth' }),
    })] : [])]);
    $('full').textContent = words.full;
    $('full').hidden = chosen.length < MAX_CHOSEN;
    for (const [code, item] of items) {
      item.setAttribute('aria-pressed', String(chosen.includes(code)));
      item.setAttribute('aria-disabled', String(chosen.length >= MAX_CHOSEN && !chosen.includes(code)));
    }
  }

  // ── All settings ─────────────────────────────────────────────────────────

  function listItem({
    code, address, factoryName, range, unit,
  }, changes) {
    const words = texts().current;
    const limits = range && `${fill(words.range, { min: plainValue(range[0]), max: plainValue(range[1]) })}${unit ? `\u00a0${unit}` : ''}`;
    const facts = [factoryName, hasNumber(code) ? address : '', limits].filter(Boolean).join(' · ');
    const item = el(
      'button',
      {
        type: 'button', key: code, className: 'setting', onclick: () => toggle(code),
      },
      el('b', { textContent: code }), el('span', { textContent: name(code) }), el('strong', { textContent: valueText(code, settingOf(code).value) }),
      el('small', { textContent: facts }),
    );
    const last = changes[changes.length - 1];
    if (last) {
      item.append(el('small', {
        className: 'last',
        textContent: [
          fill(words.last, { time: when(last.time), from: valueText(code, last.from) }), originText(last.origin),
          changes.length > 1 ? fill(words.count, { n: number(changes.length, 0) }) : '',
        ].filter(Boolean).join(' · '),
      }));
    }
    return item;
  }

  /** All settings with their value now, in groups; the search box leaves out the others. */
  function showList() {
    const words = texts();
    const known = overview?.settings ?? [];
    $('current').hidden = !known.length;
    if (!known.length) return;
    $('current-title').textContent = `${words.current.title} (${known.length})`;
    // Of the last measurement, or of a change that the app saw after it
    const measured = data.lastMeasured(page.model());
    const time = Math.max(measured ?? 0, ...overview.changes.slice(-1).map((change) => change.time));
    $('current-hint').textContent = `${time ? `${fill(words.current.time, { time: when(time) })} ` : ''}${words.current.hint}`;

    const query = ($('search').value ?? '').trim().toLowerCase();
    if (listed === `${received} ${query}`) return;
    listed = `${received} ${query}`;
    const terms = query.split(/\s+/);
    const isFound = ({ code, address, factoryName }) => terms.every((term) => (
      `${code} ${name(code)} ${factoryName} ${address}`.toLowerCase().includes(term)));
    const changesOf = (code) => overview.changes.filter((change) => change.code === code);
    items = new Map();
    const groups = [...new Set(known.map(({ group }) => group))].map((group, i) => {
      const settings = known.filter((setting) => setting.group === group);
      const found = settings.filter(isFound);
      if (!found.length) return null;
      const changed = settings.filter(({ code }) => changesOf(code).length).length;
      const count = [number(settings.length, 0), changed ? fill(words.current.changed, { n: changed }) : ''].filter(Boolean).join(' · ');
      for (const setting of found) items.set(setting.code, listItem(setting, changesOf(setting.code)));
      const details = el(
        'details', { open: Boolean(query) || (openGroups.get(group) ?? (i === 0 || window.innerWidth > NARROW)) },
        el('summary', { key: group }, words.groups[group] ?? group, el('small', { textContent: count })), ...found.map(({ code }) => items.get(code)),
      );
      // Searching opens the groups, but that is not a choice of the user
      if (!query) details.ontoggle = () => openGroups.set(group, details.open);
      return details;
    }).filter(Boolean);
    replace($('groups'), groups);
    $('not-found').textContent = words.search.none;
    $('not-found').hidden = groups.length > 0;
    showChosen();
  }

  function addControls() {
    const words = texts();
    $('moments-title').textContent = words.moments.title;
    $('clear-moments').textContent = words.moments.clear;
    $('clear-moments').onclick = () => {
      pins.A = null;
      pins.B = null;
      nextPin = 'A';
      page.render();
      showMoments();
    };
    $('changes-title').textContent = words.changes.title;
    $('changes-hint').textContent = words.changes.hint;
    $('automatic').onchange = () => {
      withAutomatic = $('automatic').checked;
      rows = ROWS;
      page.render();
      showChanges();
    };
    const search = $('search');
    search.placeholder = words.search.placeholder;
    search.setAttribute('aria-label', words.search.label);
    for (const id of ['chosen', 'picked']) $(id).setAttribute('aria-label', words.search.chosen);
    search.oninput = showList;
  }

  function showAll() {
    showMoments();
    showEffect();
    showChanges();
    showList();
  }

  /** New settings from the app; true when something is different. */
  function update(answer) {
    const content = JSON.stringify(answer);
    if (content === received) return false;
    received = content;
    overview = answer;
    chosen = chosen.filter((code) => settingOf(code));
    showChosen();
    return true;
  }

  /** The settings that changed or are chosen, as columns of the CSV. */
  function columns() {
    if (!overview) return [];
    const changed = new Set(overview.changes.map(({ code }) => code));
    return overview.settings.filter(({ code }) => changed.has(code) || chosen.includes(code)).map((setting) => {
      const own = { settings: [setting], changes: overview.changes.filter(({ code }) => code === setting.code) };
      return {
        name: `${fullName(setting.code)}${setting.unit ? ` (${setting.unit})` : ''}`,
        at: (time) => {
          const value = data.settingAt(own, setting.code, time);
          return setting.isText && value !== null ? valueText(setting.code, value) : value;
        },
      };
    });
  }

  return {
    addControls,
    chosen: () => (overview ? chosen : []),
    columns,
    decorate,
    fullName,
    pin,
    showAll,
    steps,
    tipLines,
    unit: (code) => settingOf(code).unit,
    update,
  };
};
