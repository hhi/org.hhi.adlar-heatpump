/* global document, window, localStorage */

'use strict';

/**
 * Changing values needs the access code from the device settings. `adlarAccessFetch` works like fetch: it
 * sends the code that this browser remembers and asks for it when the server refuses with status 401.
 */
(() => {
  const HEADER = 'X-Adlar-Access-Code';
  // Used when the browser does not allow storage, for example in an embedded page
  const memory = new Map();
  const storageKey = (scope) => `adlar-access-code${scope ? `:${scope}` : ''}`;

  function recall(scope) {
    try {
      return localStorage.getItem(storageKey(scope)) || memory.get(scope) || '';
    } catch {
      return memory.get(scope) || '';
    }
  }
  function remember(scope, code) {
    memory.set(scope, code);
    try {
      localStorage.setItem(storageKey(scope), code);
    } catch { /* memory only */ }
  }
  function forget(scope) {
    memory.delete(scope);
    try {
      localStorage.removeItem(storageKey(scope));
    } catch { /* memory only */ }
  }

  function element(tag, text, style) {
    const node = document.createElement(tag);
    if (text) node.textContent = text;
    Object.assign(node.style, style);
    return node;
  }

  /** Resolves with the entered code, or with '' when cancelled. */
  function ask(prompt, problem) {
    return new Promise((resolve) => {
      const dialog = element('dialog', '', {
        margin: 'auto',
        maxWidth: '26rem',
        padding: '1.25rem',
        border: '1px solid #8888',
        borderRadius: '10px',
        background: 'Canvas',
        color: 'CanvasText',
        font: '16px/1.45 system-ui, sans-serif',
      });
      dialog.style.colorScheme = 'light dark';
      const form = element('form', '', { margin: '0' });
      form.method = 'dialog';
      const title = element('h2', prompt.title, { margin: '0 0 .5rem', fontSize: '1.15rem', color: 'inherit' });
      title.id = 'access-code-title';
      dialog.setAttribute('aria-labelledby', title.id);
      const label = element('label', prompt.label, { display: 'block', fontWeight: '600', color: 'inherit' });
      const input = element('input', '', {
        display: 'block',
        width: '100%',
        boxSizing: 'border-box',
        margin: '.3rem 0 0',
        padding: '.55rem',
        font: '1.1rem ui-monospace, monospace',
        letterSpacing: '.08em',
        color: 'FieldText',
        background: 'Field',
        border: '1px solid #8888',
        borderRadius: '6px',
      });
      input.type = 'text'; input.required = true; input.autocomplete = 'off'; input.spellcheck = false;
      input.setAttribute('autocapitalize', 'characters');
      label.append(input);
      const buttons = element('div', '', {
        display: 'flex', justifyContent: 'flex-end', gap: '.5rem', marginTop: '1rem',
      });
      const buttonStyle = {
        padding: '.5rem .9rem', font: 'inherit', borderRadius: '6px', border: '1px solid #8888', cursor: 'pointer', color: 'ButtonText', background: 'ButtonFace',
      };
      const cancel = element('button', prompt.cancel, buttonStyle);
      cancel.type = 'button';
      const confirm = element('button', prompt.confirm, { ...buttonStyle, color: '#fff', background: '#1f6feb' });
      confirm.type = 'submit';
      buttons.append(cancel, confirm);
      form.append(title, element('p', prompt.explanation, { margin: '0 0 .8rem', color: 'inherit' }));
      if (problem) {
        const alert = element('p', problem, { margin: '0 0 .8rem', color: 'inherit', fontWeight: '600' });
        alert.setAttribute('role', 'alert');
        form.append(alert);
      }
      form.append(label, buttons);
      dialog.append(form);

      let code = '';
      cancel.addEventListener('click', () => dialog.close());
      form.addEventListener('submit', () => {
        code = input.value.toUpperCase().replace(/[^A-Z0-9]/g, '');
      });
      dialog.addEventListener('close', () => {
        dialog.remove();
        resolve(code);
      });
      document.body.append(dialog);
      dialog.showModal();
      input.focus();
    });
  }

  // Requests that are refused at the same moment share one question
  const questions = new Map();
  function askOnce(scope, prompt, problem) {
    if (!questions.has(scope)) {
      questions.set(scope, ask(prompt, problem).then((code) => {
        questions.delete(scope);
        if (code) remember(scope, code);
        return code;
      }));
    }
    return questions.get(scope);
  }

  /**
   * `scope` separates the codes of several heat pumps on one page address. `timeoutMs` counts per request,
   * so the time to enter the code is not included.
   */
  async function adlarAccessFetch(url, options = {}, { scope = '', timeoutMs = 0 } = {}) {
    for (;;) {
      const code = recall(scope);
      const controller = new window.AbortController();
      const deadline = timeoutMs ? window.setTimeout(() => controller.abort(), timeoutMs) : 0;
      let response;
      let refusal = null;
      try {
        response = await window.fetch(url, {
          ...options,
          headers: { ...options.headers, ...(code ? { [HEADER]: code } : {}) },
          signal: controller.signal,
        });
        if (response.status === 401) refusal = await response.clone().json().catch(() => null);
      } finally {
        window.clearTimeout(deadline);
      }
      if (!refusal?.prompt) return response;
      // Another request may have stored a newer code in the meantime: try that one first
      if (recall(scope) === code) {
        if (code) forget(scope);
        const entered = await askOnce(scope, refusal.prompt, code ? refusal.message || refusal.error : '');
        if (!entered) return response;
      }
    }
  }

  window.adlarAccessFetch = adlarAccessFetch;
})();
