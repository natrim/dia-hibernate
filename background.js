'use strict';

const ALARM_NAME = 'dia-hibernate-tick';
const MINIMIZE_ALARM_NAME = 'dia-hibernate-minimize';
const PARKED_PAGE = chrome.runtime.getURL('parked.html');

const DEFAULT_SETTINGS = {
  enabled: true,
  timerMinutes: 5,
  hibernateOnMinimize: true,
  minimizeDelaySeconds: 30,
  pauseExtensionsInInactiveProfile: true,
  parkActiveTabInHiddenProfile: true,
  autoReloadParkedTabOnSwitch: true,
  safeSleepMode: false,
  dimSleepingTabs: true,
  dismissedProfileTip: false,
  protectAudibleTabs: true,
  sleepPinnedTabs: false,
  whitelistedDomains: [],
  excludedExtensionIds: []
};

let opQueue = Promise.resolve();
let minimizeTimerHandle = null;

function enqueue(fn) {
  opQueue = opQueue.then(fn).catch((err) => {
    console.error('[DiaHibernate] Error:', err);
  });
  return opQueue;
}

async function getSettings() {
  const data = await chrome.storage.local.get('settings');
  return Object.assign({}, DEFAULT_SETTINGS, data.settings || {});
}

async function saveSettings(partial) {
  const current = await getSettings();
  const next = Object.assign({}, current, partial);
  await chrome.storage.local.set({ settings: next });
  return next;
}

async function getPersistentState() {
  const data = await chrome.storage.local.get([
    'isProfileHibernated',
    'pausedExtensionIds',
    'hibernatedAt',
    'lastHibernateReason'
  ]);
  return {
    isProfileHibernated: Boolean(data.isProfileHibernated),
    pausedExtensionIds: Array.isArray(data.pausedExtensionIds) ? data.pausedExtensionIds : [],
    hibernatedAt: data.hibernatedAt || null,
    lastHibernateReason: data.lastHibernateReason || null
  };
}

async function getRuntimeTimers() {
  const store = chrome.storage.session || chrome.storage.local;
  const data = await store.get([
    'tabLastSeen',
    'profileLastVisibleAt',
    'minimizedSince',
    'sleptTabRecovery',
    'manualHibernateGraceUntil'
  ]);
  const now = Date.now();
  return {
    tabLastSeen: data.tabLastSeen || {},
    profileLastVisibleAt: data.profileLastVisibleAt || now,
    minimizedSince: data.minimizedSince || null,
    sleptTabRecovery: data.sleptTabRecovery || {},
    manualHibernateGraceUntil: data.manualHibernateGraceUntil || 0
  };
}

async function saveRuntimeTimers(timers) {
  const store = chrome.storage.session || chrome.storage.local;
  await store.set(timers);
}

function isParkedUrl(url) {
  return Boolean(url && url.startsWith(PARKED_PAGE));
}

function isHttpUrl(url) {
  return Boolean(url && (url.startsWith('http://') || url.startsWith('https://')));
}

function isInternalOrUnsupportedUrl(url) {
  if (!url || isParkedUrl(url)) return true;
  return !isHttpUrl(url);
}

function stripSleepPrefix(title) {
  return String(title || '').replace(/^(\u263E\s*)+/, '');
}

function getHostname(url) {
  try {
    return new URL(url).hostname.toLowerCase();
  } catch (_) {
    return '';
  }
}

function isWhitelisted(url, whitelistedDomains) {
  const host = getHostname(url);
  if (!host) return false;
  return (whitelistedDomains || []).some((d) => {
    const clean = String(d).trim().toLowerCase();
    return clean && (host === clean || host.endsWith('.' + clean));
  });
}

function clearMinimizeSchedule() {
  if (minimizeTimerHandle !== null) {
    clearTimeout(minimizeTimerHandle);
    minimizeTimerHandle = null;
  }
  if (chrome.alarms && chrome.alarms.clear) {
    chrome.alarms.clear(MINIMIZE_ALARM_NAME);
  }
}

function scheduleMinimizeCheck(delayMs) {
  clearMinimizeSchedule();
  const safeDelay = Math.max(1000, delayMs);
  if (safeDelay < 30000) {
    minimizeTimerHandle = setTimeout(() => {
      minimizeTimerHandle = null;
      enqueue(runPeriodicCheck);
    }, safeDelay + 50);
  }
  if (chrome.alarms && chrome.alarms.create) {
    chrome.alarms.create(MINIMIZE_ALARM_NAME, { when: Date.now() + Math.max(safeDelay, 30000) });
  }
}

/**
 * Returns 'visible', 'hidden', or 'unscriptable' (for restricted pages like Chrome Web Store or PDFs).
 */
async function checkTabDomVisibility(tabId) {
  try {
    const results = await chrome.scripting.executeScript({
      target: { tabId },
      func: () => document.visibilityState === 'visible'
    });
    if (results && results[0] && typeof results[0].result === 'boolean') {
      return results[0].result ? 'visible' : 'hidden';
    }
    return 'unscriptable';
  } catch (_) {
    return 'unscriptable';
  }
}

/**
 * Probes whether THIS Chromium profile's Space is currently visible inside Dia's single window.
 * Distinguishes genuinely hidden Spaces (visibilityState === 'hidden') from focused internal or
 * restricted pages (dia://extensions, chrome://*, local PDFs, Chrome Web Store) so the active
 * profile never falsely hibernates while the user is actively using it.
 */
async function probeProfileVisibility() {
  const windows = await chrome.windows.getAll({ populate: true });
  if (!windows || windows.length === 0) {
    return { allMinimized: false, visibleTabIds: [], nonMinimizedWindowIds: new Set() };
  }

  const allMinimized = windows.every((w) => w.state === 'minimized');
  if (allMinimized) {
    return { allMinimized: true, visibleTabIds: [], nonMinimizedWindowIds: new Set() };
  }

  const visibleTabIds = [];
  const nonMinimizedWindowIds = new Set();

  for (const win of windows) {
    if (win.state === 'minimized') continue;
    nonMinimizedWindowIds.add(win.id);

    for (const tab of win.tabs || []) {
      if (!tab.active || tab.discarded || isParkedUrl(tab.url)) continue;

      if (isInternalOrUnsupportedUrl(tab.url)) {
        // Internal pages (dia://newtab, dia://extensions, file:// PDFs) cannot be scripted;
        // treat them as visible when their window is focused so we never hibernate under the user.
        if (win.focused) {
          visibleTabIds.push(tab.id);
        }
        continue;
      }

      const vis = await checkTabDomVisibility(tab.id);
      if (vis === 'visible') {
        visibleTabIds.push(tab.id);
      } else if (vis === 'unscriptable' && win.focused) {
        // Protected https:// pages (e.g. Chrome Web Store) throw on executeScript
        visibleTabIds.push(tab.id);
      }
    }
  }

  return { allMinimized: false, visibleTabIds, nonMinimizedWindowIds };
}

function isTabEligibleForSleep(tab, settings) {
  if (!tab || tab.discarded || tab.status === 'loading') return false;
  if (isParkedUrl(tab.url) || isInternalOrUnsupportedUrl(tab.url)) return false;
  if (settings.protectAudibleTabs && tab.audible) return false;
  if (!settings.sleepPinnedTabs && tab.pinned) return false;
  if (isWhitelisted(tab.url, settings.whitelistedDomains)) return false;
  return true;
}

/**
 * Checks whether a tab has unsaved user-typed content in a <textarea>, modified text <input>,
 * or editable [contenteditable] region so automatic parking never destroys in-progress writing.
 */
async function hasUnsavedFormInput(tabId) {
  try {
    const results = await chrome.scripting.executeScript({
      target: { tabId },
      func: () => {
        const active = document.activeElement;
        if (active) {
          if (active.isContentEditable && (active.innerText || '').trim().length > 0) {
            return true;
          }
          if (active.tagName === 'TEXTAREA' && active.value.trim().length > 0 && active.value !== active.defaultValue) {
            return true;
          }
        }

        const textareas = document.querySelectorAll('textarea');
        for (const ta of textareas) {
          if (ta.value && ta.value.trim().length > 0 && ta.value !== ta.defaultValue) {
            return true;
          }
        }

        const inputs = document.querySelectorAll('form input[type="text"], form input[type="email"], form input[type="url"], form input:not([type])');
        for (const inp of inputs) {
          if (inp.value && inp.value.trim().length > 0 && inp.value !== inp.defaultValue) {
            return true;
          }
        }

        if (document.designMode === 'on') return true;
        return false;
      }
    });
    return Boolean(results && results[0] && results[0].result === true);
  } catch (_) {
    return false;
  }
}

async function applyDimmedAppearanceBeforeDiscard(tabId) {
  try {
    await chrome.scripting.executeScript({
      target: { tabId },
      func: () => {
        const PREFIX = '\u263E ';
        if (!document.title.startsWith(PREFIX)) {
          window.__diaOrigTitle = document.title;
          document.title = PREFIX + document.title;
        }

        // 0-byte dimmed crescent SVG fallback so we never make extra network requests on mobile data
        const fallbackDimIcon =
          'data:image/svg+xml;charset=utf-8,' +
          encodeURIComponent(
            '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32">' +
              '<path fill="#64748b" fill-opacity="0.55" d="M21.5 19.8A9.5 9.5 0 0 1 12.2 10.5a9.4 9.4 0 0 1 1.4-5A10.5 10.5 0 1 0 26.5 18.4a9.4 9.4 0 0 1-5 1.4z"/>' +
            '</svg>'
          );

        const iconSelector = 'link[rel="icon"], link[rel="shortcut icon"]';
        const existingIcons = Array.from(document.querySelectorAll(iconSelector));
        if (!window.__diaOrigIcons) {
          window.__diaOrigIcons = existingIcons.map((el) => ({
            rel: el.getAttribute('rel') || 'icon',
            href: el.getAttribute('href') || ''
          }));
        }

        const setIcon = (href) => {
          document.querySelectorAll(iconSelector).forEach((el) => el.remove());
          const link = document.createElement('link');
          link.rel = 'icon';
          link.href = href;
          (document.head || document.documentElement).appendChild(link);
        };

        // Never fall back to fetching /favicon.ico or apple-touch-icon over the network
        const existingLink = existingIcons[0];
        if (!existingLink || !existingLink.href) {
          setIcon(fallbackDimIcon);
          return;
        }

        const srcHref = existingLink.href;
        const isDataUri = srcHref.startsWith('data:');
        let isSameOrigin = false;
        try {
          isSameOrigin = !isDataUri && new URL(srcHref, location.href).origin === location.origin;
        } catch (_) {
          isSameOrigin = false;
        }

        if (!isDataUri && !isSameOrigin) {
          setIcon(fallbackDimIcon);
          return;
        }

        const dimBlobOrDataUrl = (urlToLoad, revokeAfter) =>
          new Promise((resolve) => {
            let settled = false;
            const finish = (href) => {
              if (settled) return;
              settled = true;
              if (revokeAfter) {
                try { URL.revokeObjectURL(urlToLoad); } catch (_) {}
              }
              setIcon(href);
              resolve();
            };
            const timer = setTimeout(() => finish(fallbackDimIcon), 180);
            const img = new Image();
            img.onload = () => {
              clearTimeout(timer);
              try {
                const c = document.createElement('canvas');
                c.width = 32;
                c.height = 32;
                const ctx = c.getContext('2d');
                ctx.filter = 'grayscale(100%) opacity(38%)';
                ctx.drawImage(img, 0, 0, 32, 32);
                finish(c.toDataURL('image/png'));
              } catch (_) {
                finish(fallbackDimIcon);
              }
            };
            img.onerror = () => {
              clearTimeout(timer);
              finish(fallbackDimIcon);
            };
            img.src = urlToLoad;
          });

        if (isDataUri) {
          return dimBlobOrDataUrl(srcHref, false);
        }

        // Strict 0-byte cache-only fetch: never hits the network on mobile data
        return fetch(srcHref, { cache: 'only-if-cached', mode: 'same-origin' })
          .then((res) => (res.ok ? res.blob() : Promise.reject(new Error('not cached'))))
          .then((blob) => dimBlobOrDataUrl(URL.createObjectURL(blob), true))
          .catch(() => {
            setIcon(fallbackDimIcon);
          });
      }
    });
    // Brief yield so Chromium commits the dimmed title/icon into the tab strip before discarding
    await new Promise((r) => setTimeout(r, 60));
  } catch (_) {
    // Non-scriptable tab or already unloading; safe to proceed with discard
  }
}

async function restoreDimmedAppearance(tabId) {
  try {
    await chrome.scripting.executeScript({
      target: { tabId },
      func: () => {
        if (typeof window.__diaOrigTitle === 'string') {
          document.title = window.__diaOrigTitle;
          delete window.__diaOrigTitle;
        } else if (document.title.startsWith('\u263E ')) {
          document.title = document.title.replace(/^(\u263E\s*)+/, '');
        }

        if (Array.isArray(window.__diaOrigIcons)) {
          document.querySelectorAll('link[rel="icon"], link[rel="shortcut icon"]').forEach((el) => el.remove());
          const target = document.head || document.documentElement;
          for (const item of window.__diaOrigIcons) {
            if (!item.href) continue;
            const link = document.createElement('link');
            link.rel = item.rel;
            link.href = item.href;
            target.appendChild(link);
          }
          delete window.__diaOrigIcons;
        }
      }
    });
  } catch (_) {
    // Tab closed or non-scriptable
  }
}

async function parkTab(tab) {
  const cleanTitle = stripSleepPrefix(tab.title || tab.url);
  // Keep parked.html strictly 0-byte offline and avoid bloating URLs with huge base64 icons
  const safeFav =
    tab.favIconUrl && tab.favIconUrl.startsWith('data:') && tab.favIconUrl.length <= 2048
      ? tab.favIconUrl
      : '';

  const params = new URLSearchParams({
    url: tab.url,
    title: cleanTitle || tab.url,
    ts: String(Date.now())
  });
  if (safeFav) {
    params.set('fav', safeFav);
  }

  try {
    await chrome.tabs.update(tab.id, { url: `${PARKED_PAGE}?${params.toString()}` });
    return true;
  } catch (_) {
    return false;
  }
}

async function trackDiscardedTab(tabId, url) {
  const timers = await getRuntimeTimers();
  timers.sleptTabRecovery[String(tabId)] = {
    url: url || '',
    discardedAt: Date.now(),
    wokenAt: null,
    retried: false
  };
  await saveRuntimeTimers(timers);
}

async function recoverDiscardedTabIfBlank(tabId) {
  try {
    const tab = await chrome.tabs.get(tabId);
    if (!tab || !tab.active || tab.discarded || tab.status !== 'complete' || isInternalOrUnsupportedUrl(tab.url)) {
      return;
    }

    const timers = await getRuntimeTimers();
    const key = String(tabId);
    const entry = timers.sleptTabRecovery[key];
    if (!entry) return;

    const results = await chrome.scripting.executeScript({
      target: { tabId },
      func: () => {
        if (document.visibilityState !== 'visible') {
          return { isEmptyDocument: false };
        }

        // Safe 0-byte layout & repaint kick without mutating <html> transform (preserves position:fixed)
        if (document.documentElement) {
          void document.documentElement.offsetHeight;
        }
        window.dispatchEvent(new Event('resize'));

        const body = document.body;
        const head = document.head;
        const hasBodyText = Boolean(body && body.innerText && body.innerText.trim().length > 0);
        const bodyChildren = body ? body.childElementCount : 0;
        const headChildren = head ? head.childElementCount : 0;
        const isEmptyDocument = !body || (!hasBodyText && bodyChildren === 0 && headChildren === 0);
        return { isEmptyDocument };
      }
    });

    const isEmpty = Boolean(results && results[0] && results[0].result && results[0].result.isEmptyDocument);
    if (isEmpty && !entry.retried) {
      entry.retried = true;
      timers.sleptTabRecovery[key] = entry;
      await saveRuntimeTimers(timers);
      await chrome.tabs.reload(tabId, { bypassCache: true });
    }
  } catch (_) {
    // Tab closed, navigated to internal URL, or not scriptable
  }
}

async function sleepSingleTab(tab, settings, allowParkActiveFallback, opts = {}) {
  if (!isTabEligibleForSleep(tab, settings)) return false;

  if (!tab.active) {
    if (settings.safeSleepMode) {
      if (!opts.forceManual && (await hasUnsavedFormInput(tab.id))) {
        return false;
      }
      return parkTab(tab);
    }

    let dimmed = false;
    if (settings.dimSleepingTabs) {
      await applyDimmedAppearanceBeforeDiscard(tab.id);
      dimmed = true;
    }
    try {
      const discarded = await chrome.tabs.discard(tab.id);
      if (discarded && discarded.discarded) {
        await trackDiscardedTab(tab.id, tab.url);
        return true;
      }
    } catch (_) {
      // Fall through to restore dimmed appearance
    }

    if (dimmed) {
      await restoreDimmedAppearance(tab.id);
    }
  } else {
    // Never call chrome.tabs.discard() on an active tab slot in Dia's multi-Space TabStripModel:
    // discarding an active tab can leave a detached/blank WebContents on return & refresh.
    if (allowParkActiveFallback && settings.parkActiveTabInHiddenProfile) {
      if (!opts.forceManual && (await hasUnsavedFormInput(tab.id))) {
        return false;
      }
      return parkTab(tab);
    }
  }

  return false;
}

async function pauseOtherExtensions(settings) {
  if (!settings.pauseExtensionsInInactiveProfile) return [];
  const pState = await getPersistentState();
  const excluded = new Set([chrome.runtime.id, ...(settings.excludedExtensionIds || [])]);

  const all = await chrome.management.getAll();
  const toPause = all.filter(
    (item) =>
      item.type === 'extension' &&
      item.enabled &&
      item.mayDisable !== false &&
      !excluded.has(item.id)
  );

  if (toPause.length === 0) return pState.pausedExtensionIds;

  const mergedIds = Array.from(new Set([...pState.pausedExtensionIds, ...toPause.map((e) => e.id)]));
  await chrome.storage.local.set({ pausedExtensionIds: mergedIds });

  await Promise.all(
    toPause.map((ext) =>
      chrome.management.setEnabled(ext.id, false).catch((err) => {
        console.warn('[DiaHibernate] Could not pause extension', ext.name, err);
      })
    )
  );

  return mergedIds;
}

async function restorePausedExtensions() {
  const pState = await getPersistentState();
  const ids = pState.pausedExtensionIds;
  if (ids.length > 0) {
    await Promise.all(
      ids.map((id) =>
        chrome.management.setEnabled(id, true).catch((err) => {
          console.warn('[DiaHibernate] Could not re-enable extension', id, err);
        })
      )
    );
  }
  await chrome.storage.local.set({
    isProfileHibernated: false,
    pausedExtensionIds: [],
    hibernatedAt: null,
    lastHibernateReason: null
  });
  return ids.length;
}

async function hibernateWholeProfile(reason) {
  const settings = await getSettings();
  const isManual = reason === 'manual-button';
  const tabs = await chrome.tabs.query({});
  let sleptCount = 0;

  for (const tab of tabs) {
    const ok = await sleepSingleTab(tab, settings, true, { forceManual: isManual });
    if (ok) sleptCount++;
  }

  const pausedIds = await pauseOtherExtensions(settings);
  await chrome.storage.local.set({
    isProfileHibernated: true,
    hibernatedAt: Date.now(),
    lastHibernateReason: reason || 'timer'
  });

  if (isManual) {
    const timers = await getRuntimeTimers();
    timers.manualHibernateGraceUntil = Date.now() + 8000;
    await saveRuntimeTimers(timers);
  }

  clearMinimizeSchedule();
  await updateBadge();
  return { sleptCount, pausedExtensionsCount: pausedIds.length };
}

async function sleepInactiveTabsNow(includeActive) {
  const settings = await getSettings();
  const tabs = await chrome.tabs.query({});
  let sleptCount = 0;

  for (const tab of tabs) {
    if (!includeActive && tab.active) continue;
    const ok = await sleepSingleTab(tab, settings, Boolean(includeActive), { forceManual: true });
    if (ok) sleptCount++;
  }

  await updateBadge();
  return sleptCount;
}

async function wakeProfile(activeTabId) {
  const now = Date.now();
  clearMinimizeSchedule();

  const timers = await getRuntimeTimers();
  timers.profileLastVisibleAt = now;
  timers.minimizedSince = null;
  timers.manualHibernateGraceUntil = 0;
  if (activeTabId) {
    timers.tabLastSeen[String(activeTabId)] = now;
  }
  await saveRuntimeTimers(timers);

  const pState = await getPersistentState();
  let restoredCount = 0;
  if (pState.isProfileHibernated || pState.pausedExtensionIds.length > 0) {
    restoredCount = await restorePausedExtensions();
  }

  await updateBadge();
  return restoredCount;
}

async function wakeActiveParkedTabsInFocusedWindow() {
  try {
    const windows = await chrome.windows.getAll({ populate: true });
    for (const win of windows || []) {
      if (win.state === 'minimized') continue;
      for (const tab of win.tabs || []) {
        if (!tab.active || !isParkedUrl(tab.url)) continue;
        try {
          const orig = new URL(tab.url).searchParams.get('url') || '';
          if (isHttpUrl(orig)) {
            await chrome.tabs.update(tab.id, { url: orig });
          }
        } catch (_) {
          // Ignore malformed parked URL
        }
      }
    }
  } catch (_) {
    // Ignore errors during browser exit
  }
}

async function updateBadge() {
  try {
    const settings = await getSettings();
    if (!settings.enabled) {
      await chrome.action.setBadgeText({ text: 'OFF' });
      await chrome.action.setBadgeBackgroundColor({ color: '#475569' });
      return;
    }

    const pState = await getPersistentState();
    if (pState.isProfileHibernated) {
      await chrome.action.setBadgeText({ text: 'ZZZ' });
      await chrome.action.setBadgeBackgroundColor({ color: '#3B7DDD' });
      return;
    }

    const tabs = await chrome.tabs.query({});
    const sleepingCount = tabs.filter((t) => t.discarded || isParkedUrl(t.url)).length;
    await chrome.action.setBadgeText({ text: sleepingCount > 0 ? String(sleepingCount) : '' });
    await chrome.action.setBadgeBackgroundColor({ color: '#243047' });
  } catch (_) {
    // Ignore badge errors during browser exit
  }
}

function pruneStaleRecoveryEntries(timers, liveIds, now) {
  for (const [key, entry] of Object.entries(timers.sleptTabRecovery || {})) {
    const expiredAfterWake = entry.wokenAt && now - entry.wokenAt > 2 * 60 * 1000;
    const expiredUnwoken = !entry.wokenAt && entry.discardedAt && now - entry.discardedAt > 24 * 60 * 60 * 1000;
    if (!liveIds.has(key) || expiredAfterWake || expiredUnwoken) {
      delete timers.sleptTabRecovery[key];
    }
  }
}

async function runPeriodicCheck() {
  const settings = await getSettings();
  if (!settings.enabled) {
    clearMinimizeSchedule();
    await updateBadge();
    return;
  }

  const now = Date.now();
  const thresholdMs = Math.max(1, Number(settings.timerMinutes) || 5) * 60 * 1000;
  const timers = await getRuntimeTimers();
  const pState = await getPersistentState();

  const probe = await probeProfileVisibility();

  // 1. Browser window minimized trigger
  if (probe.allMinimized) {
    if (!timers.minimizedSince) {
      timers.minimizedSince = now;
      await saveRuntimeTimers(timers);
    }
    if (settings.hibernateOnMinimize && !pState.isProfileHibernated) {
      const minDelayMs = Math.max(5, Number(settings.minimizeDelaySeconds) || 30) * 1000;
      const elapsed = now - timers.minimizedSince;
      if (elapsed >= minDelayMs) {
        await hibernateWholeProfile('window-minimized');
        return;
      }
      scheduleMinimizeCheck(minDelayMs - elapsed);
    }
  } else {
    timers.minimizedSince = null;
    clearMinimizeSchedule();
  }

  // Respect brief manual-hibernate grace window so closing the popup doesn't immediately undo
  // "Sleep whole profile" when the active tab is whitelisted, audible, or unparked.
  if (pState.isProfileHibernated && timers.manualHibernateGraceUntil && now < timers.manualHibernateGraceUntil) {
    await updateBadge();
    return;
  }

  // 2. Active visible profile Space
  if (probe.visibleTabIds.length > 0) {
    timers.profileLastVisibleAt = now;
    timers.manualHibernateGraceUntil = 0;
    for (const id of probe.visibleTabIds) {
      timers.tabLastSeen[String(id)] = now;
    }

    if (pState.isProfileHibernated || pState.pausedExtensionIds.length > 0) {
      await restorePausedExtensions();
    }

    const allTabs = await chrome.tabs.query({});
    const liveIds = new Set(allTabs.map((t) => String(t.id)));
    for (const key of Object.keys(timers.tabLastSeen)) {
      if (!liveIds.has(key)) delete timers.tabLastSeen[key];
    }
    pruneStaleRecoveryEntries(timers, liveIds, now);

    for (const tab of allTabs) {
      const key = String(tab.id);
      const inNonMinimizedWindow = probe.nonMinimizedWindowIds.has(tab.windowId);
      const isActivelyVisible = probe.visibleTabIds.includes(tab.id) || (tab.active && inNonMinimizedWindow);

      if (isActivelyVisible) {
        timers.tabLastSeen[key] = now;
        continue;
      }
      if (!timers.tabLastSeen[key]) {
        timers.tabLastSeen[key] = now;
        continue;
      }
      if (now - timers.tabLastSeen[key] >= thresholdMs) {
        // Active tabs inside minimized secondary windows can be parked cleanly
        const allowPark = tab.active && !inNonMinimizedWindow;
        const slept = await sleepSingleTab(tab, settings, allowPark);
        if (slept) timers.tabLastSeen[key] = now;
      }
    }

    await saveRuntimeTimers(timers);
    await updateBadge();
    return;
  }

  // 3. Profile Space is hidden (user switched to another Space via Alt+1/2/3 or window covered/minimized)
  const allTabs = await chrome.tabs.query({});
  const liveIds = new Set(allTabs.map((t) => String(t.id)));
  pruneStaleRecoveryEntries(timers, liveIds, now);
  await saveRuntimeTimers(timers);

  if (!pState.isProfileHibernated && now - timers.profileLastVisibleAt >= thresholdMs) {
    await hibernateWholeProfile('inactive-profile-timer');
    return;
  }

  if (pState.isProfileHibernated) {
    for (const tab of allTabs) {
      await sleepSingleTab(tab, settings, true);
    }
  }

  await updateBadge();
}

function ensureAlarm() {
  chrome.alarms.get(ALARM_NAME, (existing) => {
    if (!existing) {
      chrome.alarms.create(ALARM_NAME, { periodInMinutes: 0.5 });
    }
  });
}

chrome.runtime.onInstalled.addListener(() => {
  ensureAlarm();
  enqueue(async () => {
    const data = await chrome.storage.local.get('settings');
    if (!data.settings) {
      await chrome.storage.local.set({ settings: DEFAULT_SETTINGS });
    }
    await updateBadge();
  });
});

chrome.runtime.onStartup.addListener(() => {
  ensureAlarm();
  enqueue(async () => {
    await updateBadge();
  });
});

ensureAlarm();

chrome.alarms.onAlarm.addListener((alarm) => {
  if (alarm.name === ALARM_NAME || alarm.name === MINIMIZE_ALARM_NAME) {
    enqueue(runPeriodicCheck);
  }
});

chrome.tabs.onActivated.addListener((activeInfo) => {
  enqueue(async () => {
    const timers = await getRuntimeTimers();
    const key = String(activeInfo.tabId);
    if (timers.sleptTabRecovery[key]) {
      timers.sleptTabRecovery[key].wokenAt = Date.now();
      timers.sleptTabRecovery[key].retried = false;
      await saveRuntimeTimers(timers);
    }
    await wakeProfile(activeInfo.tabId);
  });
});

chrome.tabs.onUpdated.addListener((tabId, changeInfo, tab) => {
  if (!changeInfo.status) return;

  enqueue(async () => {
    const key = String(tabId);
    const now = Date.now();
    const timers = await getRuntimeTimers();

    if (changeInfo.status === 'loading') {
      timers.tabLastSeen[key] = now;
      await saveRuntimeTimers(timers);

      // Only wake a hibernated profile if this reloading tab is genuinely visible in the foreground Space
      // (never wake hidden Dia Spaces whose unparked active tab auto-refreshes in the background).
      if (tab && tab.active && !isParkedUrl(tab.url)) {
        const pState = await getPersistentState();
        if (pState.isProfileHibernated || pState.pausedExtensionIds.length > 0) {
          const vis = await checkTabDomVisibility(tabId);
          if (vis === 'visible') {
            await wakeProfile(tabId);
          }
        }
      }
      return;
    }

    if (changeInfo.status === 'complete') {
      const entry = timers.sleptTabRecovery[key];
      if (!entry) return;

      if (entry.wokenAt && now - entry.wokenAt > 2 * 60 * 1000) {
        delete timers.sleptTabRecovery[key];
        await saveRuntimeTimers(timers);
        return;
      }

      if (!entry.wokenAt) {
        entry.wokenAt = now;
        timers.sleptTabRecovery[key] = entry;
        await saveRuntimeTimers(timers);
      }

      // Await inline inside enqueue so MV3 service worker stays active through the brief render settle
      await new Promise((r) => setTimeout(r, 250));
      await recoverDiscardedTabIfBlank(tabId);
    }
  });
});

chrome.tabs.onCreated.addListener((tab) => {
  enqueue(async () => {
    const timers = await getRuntimeTimers();
    timers.tabLastSeen[String(tab.id)] = Date.now();
    await saveRuntimeTimers(timers);

    if (tab.active) {
      const pState = await getPersistentState();
      if (pState.isProfileHibernated || pState.pausedExtensionIds.length > 0) {
        // Verify visibility before waking so background-created tabs in hidden Spaces don't wake the profile
        const vis = isHttpUrl(tab.url) ? await checkTabDomVisibility(tab.id) : 'unscriptable';
        if (vis === 'visible') {
          await wakeProfile(tab.id);
        } else {
          await updateBadge();
        }
      } else {
        await updateBadge();
      }
    } else {
      await updateBadge();
    }
  });
});

chrome.tabs.onRemoved.addListener((tabId) => {
  enqueue(async () => {
    const timers = await getRuntimeTimers();
    delete timers.tabLastSeen[String(tabId)];
    delete timers.sleptTabRecovery[String(tabId)];
    await saveRuntimeTimers(timers);
    await updateBadge();
  });
});

if (chrome.management && chrome.management.onEnabled) {
  chrome.management.onEnabled.addListener((info) => {
    if (!info || !info.id) return;
    enqueue(async () => {
      const pState = await getPersistentState();
      if (pState.pausedExtensionIds.includes(info.id)) {
        const remaining = pState.pausedExtensionIds.filter((id) => id !== info.id);
        await chrome.storage.local.set({ pausedExtensionIds: remaining });
      }
    });
  });
}

if (chrome.management && chrome.management.onUninstalled) {
  chrome.management.onUninstalled.addListener((id) => {
    if (!id) return;
    enqueue(async () => {
      const pState = await getPersistentState();
      if (pState.pausedExtensionIds.includes(id)) {
        const remaining = pState.pausedExtensionIds.filter((x) => x !== id);
        await chrome.storage.local.set({ pausedExtensionIds: remaining });
      }
    });
  });
}

chrome.windows.onFocusChanged.addListener((windowId) => {
  const NONE = chrome.windows && typeof chrome.windows.WINDOW_ID_NONE === 'number'
    ? chrome.windows.WINDOW_ID_NONE
    : -1;

  if (windowId === NONE) {
    // Lightweight check when Alt+Tabbing away: only run full check if windows were minimized
    enqueue(async () => {
      const settings = await getSettings();
      if (!settings.enabled || !settings.hibernateOnMinimize) return;
      const windows = await chrome.windows.getAll({});
      if (windows && windows.length > 0 && windows.every((w) => w.state === 'minimized')) {
        await runPeriodicCheck();
      }
    });
    return;
  }

  enqueue(runPeriodicCheck);
});

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (!msg || typeof msg.type !== 'string') return false;

  if (msg.type === 'TAB_VISIBLE') {
    const tabId = sender && sender.tab ? sender.tab.id : null;
    enqueue(async () => {
      await wakeProfile(tabId);
      const settings = await getSettings();
      sendResponse({ ok: true, autoReloadParkedTabOnSwitch: settings.autoReloadParkedTabOnSwitch });
    });
    return true;
  }

  if (msg.type === 'WAKE_PROFILE') {
    const tabId = sender && sender.tab ? sender.tab.id : null;
    enqueue(async () => {
      const restored = await wakeProfile(tabId);
      const settings = await getSettings();
      const autoReload = settings.autoReloadParkedTabOnSwitch !== false;
      const rawUrl = typeof msg.targetUrl === 'string' ? msg.targetUrl : '';
      let navigated = false;

      if ((msg.forceNavigate || autoReload) && isHttpUrl(rawUrl) && tabId) {
        try {
          await chrome.tabs.update(tabId, { url: rawUrl });
          navigated = true;
        } catch (_) {
          navigated = false;
        }
      } else if (!tabId && (msg.forceNavigate || autoReload)) {
        // Triggered from the extension popup's "Wake profile & extensions" button
        await wakeActiveParkedTabsInFocusedWindow();
      }

      sendResponse({
        ok: true,
        restoredExtensions: restored,
        autoReloadParkedTabOnSwitch: settings.autoReloadParkedTabOnSwitch,
        navigated
      });
    });
    return true;
  }

  if (msg.type === 'GET_STATUS') {
    enqueue(async () => {
      const settings = await getSettings();
      const pState = await getPersistentState();
      const timers = await getRuntimeTimers();
      const tabs = await chrome.tabs.query({});
      const allExts = await chrome.management.getAll();
      const sleepingTabs = tabs.filter((t) => t.discarded || isParkedUrl(t.url)).length;
      const otherExts = allExts
        .filter((e) => e.type === 'extension' && e.id !== chrome.runtime.id)
        .map((e) => ({ id: e.id, name: e.name, enabled: e.enabled, mayDisable: e.mayDisable !== false }));

      sendResponse({
        ok: true,
        settings,
        state: {
          isProfileHibernated: pState.isProfileHibernated,
          pausedExtensionIds: pState.pausedExtensionIds,
          hibernatedAt: pState.hibernatedAt,
          lastHibernateReason: pState.lastHibernateReason,
          profileLastVisibleAt: timers.profileLastVisibleAt,
          totalTabs: tabs.length,
          sleepingTabs,
          awakeTabs: tabs.length - sleepingTabs,
          extensions: otherExts
        }
      });
    });
    return true;
  }

  if (msg.type === 'SAVE_SETTINGS') {
    enqueue(async () => {
      const partial = msg.settings || {};
      const updated = await saveSettings(partial);
      const pState = await getPersistentState();

      // If master toggle or extension-pausing is turned OFF while profile is asleep, restore paused extensions immediately
      if (
        (partial.enabled === false || partial.pauseExtensionsInInactiveProfile === false) &&
        (pState.isProfileHibernated || pState.pausedExtensionIds.length > 0)
      ) {
        await restorePausedExtensions();
      } else if (Array.isArray(partial.excludedExtensionIds) && pState.pausedExtensionIds.length > 0) {
        // If user marked an extension "kept always awake" while asleep, re-enable it immediately
        const excludedSet = new Set(updated.excludedExtensionIds || []);
        const toWakeNow = pState.pausedExtensionIds.filter((id) => excludedSet.has(id));
        if (toWakeNow.length > 0) {
          await Promise.all(
            toWakeNow.map((id) =>
              chrome.management.setEnabled(id, true).catch((err) => {
                console.warn('[DiaHibernate] Could not re-enable excluded extension', id, err);
              })
            )
          );
          const remaining = pState.pausedExtensionIds.filter((id) => !excludedSet.has(id));
          await chrome.storage.local.set({ pausedExtensionIds: remaining });
        }
      }

      // If user just whitelisted a domain while sitting on its parked card, wake that tab immediately
      if (Array.isArray(partial.whitelistedDomains)) {
        const tabs = await chrome.tabs.query({ active: true });
        for (const tab of tabs || []) {
          if (!isParkedUrl(tab.url)) continue;
          try {
            const orig = new URL(tab.url).searchParams.get('url') || '';
            if (isHttpUrl(orig) && isWhitelisted(orig, updated.whitelistedDomains)) {
              await chrome.tabs.update(tab.id, { url: orig });
            }
          } catch (_) {}
        }
      }

      await updateBadge();
      sendResponse({ ok: true, settings: updated });
    });
    return true;
  }

  if (msg.type === 'SLEEP_INACTIVE_TABS_NOW') {
    enqueue(async () => {
      const count = await sleepInactiveTabsNow(false);
      sendResponse({ ok: true, sleptCount: count });
    });
    return true;
  }

  if (msg.type === 'HIBERNATE_PROFILE_NOW') {
    enqueue(async () => {
      const res = await hibernateWholeProfile('manual-button');
      sendResponse({ ok: true, ...res });
    });
    return true;
  }

  return false;
});
