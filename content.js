'use strict';

const submittedForms = new WeakMap();
globalThis.diaHibernateSubmittedForms = submittedForms;

function trackFormEdit(event) {
  const form = event.target.form;
  if (event.isTrusted && submittedForms.has(form)) submittedForms.set(form, true);
}

document.addEventListener('input', trackFormEdit, true);
document.addEventListener('change', trackFormEdit, true);
document.addEventListener('submit', (event) => {
  if (!event.isTrusted) return;
  setTimeout(() => {
    if (!event.defaultPrevented) submittedForms.set(event.target, false);
  }, 0);
}, true);
document.addEventListener('reset', (event) => {
  setTimeout(() => {
    if (!event.defaultPrevented) submittedForms.delete(event.target);
  }, 0);
}, true);

function notifyIfVisible(event) {
  if (event.isTrusted && document.visibilityState === 'visible') {
    try {
      chrome.runtime.sendMessage({ type: 'TAB_VISIBLE' }, () => {
        void chrome.runtime.lastError;
      });
    } catch (_) {
      // Ignore invalidated extension context after reload
    }
  }
}

if (window === window.top) {
  document.addEventListener('visibilitychange', notifyIfVisible, { passive: true });
  window.addEventListener('focus', notifyIfVisible, { passive: true });
}
