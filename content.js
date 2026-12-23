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

function notifyProfileVisibility(event) {
  if (event.isTrusted) {
    const type = document.visibilityState === 'visible' ? 'TAB_VISIBLE' : 'TAB_HIDDEN';
    if (type === 'TAB_HIDDEN' && event.type !== 'visibilitychange') return;
    try {
      chrome.runtime.sendMessage({ type }, () => {
        void chrome.runtime.lastError;
      });
    } catch (_) {
      // Ignore invalidated extension context after reload
    }
  }
}

if (window === window.top) {
  document.addEventListener('visibilitychange', notifyProfileVisibility, { passive: true });
  window.addEventListener('focus', notifyProfileVisibility, { passive: true });
}
