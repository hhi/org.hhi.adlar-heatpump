/* global document, window */

'use strict';

/**
 * Keeps a chosen value in its field while the pages refresh. After a change the app reports the old value until
 * it has read the heat pump again, so the field waits until the reported value matches. When that does not
 * happen in time, the field shows the reported value again.
 */
(() => {
  const HOLD_MS = 60_000;
  const held = new Map();

  function same(a, b) {
    if (String(a) === String(b)) return true;
    const difference = Math.abs(Number(a) - Number(b));
    return Number.isFinite(difference) && difference < 0.05;
  }

  function onEdit(event) {
    const { id } = event.target;
    if (id) held.set(id, { until: Date.now() + HOLD_MS });
  }
  document.addEventListener('input', onEdit);
  document.addEventListener('change', onEdit);

  window.adlarEditedFields = {
    /** The heat pump accepted `value` from this field. */
    written(id, value) {
      const field = document.getElementById(id);
      // A newer choice that has not been sent yet stays as it is
      if (held.has(id) && !same(field.value, value)) return;
      if (!same(field.value, value)) field.value = String(value);
      held.set(id, { until: Date.now() + HOLD_MS, written: value });
    },
    /** Whether a refresh may put the reported value in this field. */
    mayUpdate(id, reported) {
      if (reported == null || document.activeElement === document.getElementById(id)) return false;
      const hold = held.get(id);
      if (!hold) return true;
      const confirmed = 'written' in hold && same(hold.written, reported);
      if (!confirmed && Date.now() < hold.until) return false;
      held.delete(id);
      return true;
    },
  };
})();
