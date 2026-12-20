'use strict';

(function () {
  const params = new URLSearchParams(window.location.search);
  const targetUrl = params.get('url') || '';
  const rawTitle = params.get('title') || targetUrl || 'Sleeping tab';
  const targetTitle = rawTitle.replace(/^(\u263E\s*)+/, '') || targetUrl || 'Sleeping tab';
  const favUrl = params.get('fav') || '';
  const parkedAt = Number(params.get('ts') || 0);

  const titleEl = document.getElementById('pageTitle');
  const urlEl = document.getElementById('pageUrl');
  const domainTag = document.getElementById('domainTag');
  const favEl = document.getElementById('fav');
  const resumeBtn = document.getElementById('resumeBtn');
  const resumeLabel = document.getElementById('resumeLabel');

  document.title = `\u263E ${targetTitle}`;
  titleEl.textContent = targetTitle;
  urlEl.textContent = targetUrl;

  // Set a dimmed gray moon favicon on the parked tab so it visually matches discarded tabs in Dia's sidebar
  const dimFav =
    'data:image/svg+xml;charset=utf-8,' +
    encodeURIComponent(
      '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32">' +
        '<path fill="#64748b" fill-opacity="0.55" d="M21.5 19.8A9.5 9.5 0 0 1 12.2 10.5a9.4 9.4 0 0 1 1.4-5A10.5 10.5 0 1 0 26.5 18.4a9.4 9.4 0 0 1-5 1.4z"/>' +
      '</svg>'
    );
  const iconLink = document.querySelector('link[rel="icon"]');
  if (iconLink) iconLink.href = dimFav;

  try {
    if (targetUrl) {
      domainTag.textContent = new URL(targetUrl).hostname;
    }
  } catch (_) {
    domainTag.textContent = '';
  }

  // Strictly 0-byte offline: only render small inline data: favicons, never fetch remote http(s) URLs
  if (favUrl && favUrl.startsWith('data:') && favUrl.length <= 2048) {
    favEl.src = favUrl;
    favEl.style.display = 'block';
    favEl.addEventListener('error', () => {
      favEl.style.display = 'none';
    });
  }

  let wasHidden = document.visibilityState !== 'visible';
  let waking = false;

  const isSafeHttpUrl =
    targetUrl.startsWith('http://') || targetUrl.startsWith('https://');

  function wakeAndMaybeNavigate(forceNavigate) {
    if (waking) return;
    waking = true;
    resumeLabel.textContent = 'Waking profile...';

    chrome.runtime.sendMessage(
      {
        type: 'WAKE_PROFILE',
        targetUrl: isSafeHttpUrl ? targetUrl : '',
        forceNavigate: Boolean(forceNavigate)
      },
      (resp) => {
        void chrome.runtime.lastError;
        if (resp && resp.navigated) return;
        const autoReload = resp && resp.autoReloadParkedTabOnSwitch !== false;
        if ((forceNavigate || autoReload) && isSafeHttpUrl) {
          window.location.replace(targetUrl);
        } else {
          waking = false;
          resumeLabel.textContent = 'Open page now (profile awake)';
        }
      }
    );
  }

  resumeBtn.addEventListener('click', () => wakeAndMaybeNavigate(true));

  window.addEventListener('keydown', (e) => {
    if (e.key === 'Enter' || e.key === ' ') {
      e.preventDefault();
      wakeAndMaybeNavigate(true);
    }
  });

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') {
      wasHidden = true;
    } else if (document.visibilityState === 'visible' && wasHidden) {
      wakeAndMaybeNavigate(false);
    }
  });

  // If Dia restored this parked tab directly into a visible Space (e.g. after browser restart),
  // auto-wake it as long as it wasn't just manually parked in the last few seconds.
  if (document.visibilityState === 'visible' && isSafeHttpUrl) {
    const ageMs = parkedAt > 0 ? Date.now() - parkedAt : Infinity;
    if (ageMs > 3000) {
      wakeAndMaybeNavigate(false);
    }
  }
})();
