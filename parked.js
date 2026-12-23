'use strict';

(function () {
  const resumeBtn = document.getElementById('resumeBtn');
  const resumeLabel = document.getElementById('resumeLabel');
  let wakeOnFocus = false;
  let tabId;
  let ready = false;
  let waking = false;

  function wakeAndMaybeNavigate(openPage) {
    if (!ready || waking) return;
    waking = true;
    resumeLabel.textContent = 'Waking profile...';

    chrome.runtime.sendMessage({ type: 'WAKE_PROFILE', openPage }, (resp) => {
      void chrome.runtime.lastError;
      if (resp?.waitingForFocus) {
        wakeOnFocus = true;
        resumeLabel.textContent = 'Wake & open page';
      } else if (!resp?.ok) {
        resumeLabel.textContent = 'Could not wake profile. Retry';
      } else if (resp.pendingExtensions > 0) {
        resumeLabel.textContent = 'Extensions still paused. Retry';
      } else if (resp.url) {
        const target = new URL(resp.url);
        if (target.protocol === 'http:' || target.protocol === 'https:') {
          window.location.replace(target.href);
          return;
        }
        resumeLabel.textContent = 'Page unavailable';
      } else {
        resumeLabel.textContent = 'Open page now (profile awake)';
      }
      waking = false;
    });
  }

  resumeBtn.addEventListener('click', (event) => {
    if (event.isTrusted && document.visibilityState === 'visible' && document.hasFocus()) {
      wakeAndMaybeNavigate(true);
    }
  });

  window.addEventListener('keydown', (event) => {
    if (event.isTrusted && document.visibilityState === 'visible' && document.hasFocus() &&
        (event.key === 'Enter' || event.key === ' ')) {
      event.preventDefault();
      wakeAndMaybeNavigate(true);
    }
  });

  function wakeOnReturn() {
    if (!ready || waking || !wakeOnFocus || document.visibilityState !== 'visible' || !document.hasFocus()) return;
    wakeOnFocus = false;
    wakeAndMaybeNavigate(false);
  }

  document.addEventListener('visibilitychange', (event) => {
    if (!event.isTrusted) return;
    wakeOnFocus = document.visibilityState === 'visible';
    wakeOnReturn();
  });
  window.addEventListener('focus', wakeOnReturn);

  chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
    if (sender.id !== chrome.runtime.id || sender.tab ||
        msg?.type !== 'CHECK_PARKED_TAB' || msg.tabId !== tabId || msg.url !== window.location.href) return;
    wakeOnReturn();
    sendResponse(true);
  });

  chrome.runtime.sendMessage({ type: 'GET_PARKED_PAGE' }, (resp) => {
    void chrome.runtime.lastError;
    if (!resp?.page) {
      resumeLabel.textContent = 'Page unavailable';
      return;
    }
    if (resp.parkedUrl !== window.location.href) {
      history.replaceState(null, '', resp.parkedUrl);
    }

    tabId = resp.tabId;
    const { url, title } = resp.page;
    const { titlePrefix, icon } = resp.appearance;
    document.title = titlePrefix + (title || url);
    if (icon) {
      const favicon = document.querySelector('link[rel="icon"]');
      favicon.type = 'image/svg+xml';
      favicon.href = icon;
    }
    document.getElementById('pageTitle').textContent = title || url;
    document.getElementById('pageUrl').textContent = url;
    document.getElementById('domainTag').textContent = new URL(url).hostname;
    ready = true;
    resumeBtn.disabled = false;
    wakeOnReturn();
  });
})();
