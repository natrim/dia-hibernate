'use strict';

const ALARM_NAME = 'dia-hibernate-tick';
const MINIMIZE_ALARM_NAME = 'dia-hibernate-minimize';
const STARTUP_DISCARD_WINDOW_MS = 5000;
const TAB_RESPONSE_TIMEOUT_MS = 300;
const PARKED_PAGE = chrome.runtime.getURL('parked.html');
const POPUP_PAGE = chrome.runtime.getURL('popup.html');
const SLEEPING_TAB_ICON =
  'data:image/svg+xml;charset=utf-8,' +
  encodeURIComponent(
    '<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 32 32">' +
      '<path fill="#64748b" fill-opacity="0.55" d="M21.5 19.8A9.5 9.5 0 0 1 12.2 10.5a9.4 9.4 0 0 1 1.4-5A10.5 10.5 0 1 0 26.5 18.4a9.4 9.4 0 0 1-5 1.4z"/>' +
    '</svg>'
  );
const markSegmenter = new Intl.Segmenter();

const DEFAULT_SETTINGS = {
  enabled: true,
  timerMinutes: 5,
  inactiveTabLimit: 0,
  discardTabsOnStartup: false,
  hibernateOnMinimize: true,
  minimizeDelaySeconds: 30,
  pauseExtensionsInInactiveProfile: false,
  autoAddNewExtensions: false,
  parkActiveTabInHiddenProfile: true,
  autoReloadParkedTabOnSwitch: true,
  safeSleepMode: false,
  dimSleepingTabs: true,
  markSleepingTabs: true,
  sleepingTabMark: '\u263E',
  dismissedProfileTip: false,
  protectAudibleTabs: true,
  protectFocusedSplitTabs: false,
  keepTabsAwakeOffline: false,
  protectUnsavedForms: false,
  sleepPinnedTabs: false,
  whitelistedDomains: [],
  pausableExtensionIds: []
};

const storageReady = chrome.storage.local.setAccessLevel({ accessLevel: 'TRUSTED_CONTEXTS' }).catch((err) => {
  console.error('[DiaHibernate] Could not restrict extension storage:', err);
  return false;
});
let opQueue = Promise.resolve();
let settingsQueue = Promise.resolve();
let startupDiscardUntil = 0;
let minimizeTimerHandle = null;
const startupTabsAwaitingUrl = new Set();

function enqueue(fn) {
  opQueue = opQueue.then(async () => {
    if (await storageReady !== false) await fn();
  }).catch((err) => {
    console.error('[DiaHibernate] Error:', err);
  });
  return opQueue;
}

async function getSettings() {
  const data = await chrome.storage.local.get('settings');
  return readSettings(data.settings);
}

function readSettings(stored) {
  const saved = validSettings(stored);
  return {
    ...DEFAULT_SETTINGS,
    ...saved,
    markSleepingTabs: saved.markSleepingTabs ?? saved.dimSleepingTabs ?? DEFAULT_SETTINGS.markSleepingTabs
  };
}

function updateStoredSettings(update) {
  const write = settingsQueue.then(async () => {
    if (await storageReady === false) throw new Error('Extension storage unavailable');
    const data = await chrome.storage.local.get(['settings', 'knownExtensionIds']);
    const current = readSettings(data.settings);
    const changes = await update(current, data.knownExtensionIds || []);
    if (changes) await chrome.storage.local.set(changes);
    return changes?.settings ?? current;
  });
  settingsQueue = write.catch(() => {});
  return write;
}

function saveSettings(partial) {
  return updateStoredSettings(async (current) => {
    const settings = { ...current, ...validSettings(partial) };
    if (settings.autoAddNewExtensions === current.autoAddNewExtensions) return { settings };
    const installed = settings.autoAddNewExtensions ? await chrome.management.getAll() : [];
    const knownExtensionIds = installed.filter(isOtherExtension).map((ext) => ext.id);
    return { settings, knownExtensionIds };
  });
}

async function waitForTabResponse(response) {
  let timeout;
  try {
    return await Promise.race([
      response,
      new Promise((resolve) => {
        timeout = setTimeout(resolve, TAB_RESPONSE_TIMEOUT_MS);
      })
    ]);
  } finally {
    clearTimeout(timeout);
  }
}

function isValidSleepingTabMark(mark) {
  if (typeof mark !== 'string' || mark.length > 32 || /[\p{Cc}\p{Bidi_Control}]/u.test(mark)) {
    return false;
  }
  const segments = markSegmenter.segment(mark.trim())[Symbol.iterator]();
  return !segments.next().done && segments.next().done;
}

function validSettings(settings) {
  const valid = {};
  for (const [key, value] of Object.entries(settings || {})) {
    if (!Object.hasOwn(DEFAULT_SETTINGS, key)) continue;
    if (
      (typeof DEFAULT_SETTINGS[key] === 'boolean' && typeof value === 'boolean') ||
      (key === 'timerMinutes' && Number.isInteger(value) && value >= 1 && value <= 240) ||
      (key === 'inactiveTabLimit' && Number.isSafeInteger(value) && value >= 0) ||
      (key === 'minimizeDelaySeconds' && [10, 30, 60, 300].includes(value)) ||
      (key === 'sleepingTabMark' && isValidSleepingTabMark(value)) ||
      (key === 'whitelistedDomains' && Array.isArray(value) &&
        value.every((domain) => typeof domain === 'string')) ||
      (key === 'pausableExtensionIds' && Array.isArray(value) &&
        value.every((id) => typeof id === 'string' && /^[a-p]{32}$/.test(id)))
    ) {
      if (key === 'pausableExtensionIds') valid[key] = value.filter((id) => id !== chrome.runtime.id);
      else if (key === 'sleepingTabMark') valid[key] = value.trim();
      else valid[key] = value;
    }
  }
  return valid;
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
    pausedExtensionIds: Array.isArray(data.pausedExtensionIds)
      ? data.pausedExtensionIds.filter((id) => id !== chrome.runtime.id)
      : [],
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
    'manualHibernateGraceUntil'
  ]);
  const now = Date.now();
  return {
    tabLastSeen: data.tabLastSeen || {},
    profileLastVisibleAt: data.profileLastVisibleAt || now,
    minimizedSince: data.minimizedSince || null,
    manualHibernateGraceUntil: data.manualHibernateGraceUntil || 0
  };
}

async function saveRuntimeTimers(timers) {
  const store = chrome.storage.session || chrome.storage.local;
  await store.set(timers);
}

function isParkedUrl(url) {
  return typeof url === 'string' && url.split(/[?#]/, 1)[0] === PARKED_PAGE;
}

function isWebUrl(url) {
  try {
    const protocol = new URL(url).protocol;
    return protocol === 'http:' || protocol === 'https:';
  } catch (_) {
    return false;
  }
}

function parkedKey(url) {
  if (!isParkedUrl(url)) return null;
  const id = new URL(url).searchParams.get('id');
  return /^[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/.test(id) ? `parked:${id}` : null;
}

async function getParkedPage(url) {
  const key = parkedKey(url);
  const params = new URL(url).searchParams;
  const page = key
    ? (await chrome.storage.local.get(key))[key]
    : { url: params.get('url'), title: params.get('title'), parkedAt: Number(params.get('ts')) };
  return page && isWebUrl(page.url) ? page : null;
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

async function checkTabDomVisibility(tabId) {
  try {
    const results = await waitForTabResponse(chrome.scripting.executeScript({
      target: { tabId },
      func: () => document.visibilityState === 'visible'
    }));
    return results?.[0]?.result ?? null;
  } catch (_) {
    return null;
  }
}

function notifyParkedTab(tab, activated) {
  const { id: tabId, url } = tab;
  return chrome.runtime.sendMessage({ type: 'CHECK_PARKED_TAB', tabId, url, activated }).catch(() => false);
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
    return { allMinimized: false, allHidden: false, visibleTabIds: [], nonMinimizedWindowIds: new Set() };
  }

  const allMinimized = windows.every((w) => w.state === 'minimized');
  if (allMinimized) {
    return { allMinimized: true, allHidden: true, visibleTabIds: [], nonMinimizedWindowIds: new Set() };
  }

  const visibleTabIds = [];
  const nonMinimizedWindowIds = new Set();
  let checkedTabs = 0;
  let unknown = false;
  for (const win of windows) {
    if (win.state === 'minimized') continue;
    nonMinimizedWindowIds.add(win.id);

    for (const tab of win.tabs || []) {
      if (!tab.active) continue;
      checkedTabs++;
      if (isParkedUrl(tab.url)) void notifyParkedTab(tab, false);
      const visible = !tab.discarded && isWebUrl(tab.url)
        ? await checkTabDomVisibility(tab.id)
        : null;
      if (visible === true || (visible === null && win.focused && !isParkedUrl(tab.url) && !tab.discarded)) {
        visibleTabIds.push(tab.id);
      }
      if (visible === null) unknown = true;
    }
  }

  return {
    allMinimized: false,
    allHidden: checkedTabs > 0 && !unknown && visibleTabIds.length === 0,
    visibleTabIds,
    nonMinimizedWindowIds
  };
}

function shouldKeepTabsOffline(settings) {
  return settings.keepTabsAwakeOffline && navigator.onLine === false;
}

function isTabEligibleForSleep(tab, settings, url = tab?.url) {
  if (!tab || tab.discarded) return false;
  if (shouldKeepTabsOffline(settings)) return false;
  if (!isWebUrl(url)) return false;
  if (settings.protectAudibleTabs && tab.audible) return false;
  if (!settings.sleepPinnedTabs && tab.pinned) return false;
  if (isWhitelisted(url, settings.whitelistedDomains)) return false;
  return true;
}

async function hasUnsavedFormChanges(tabId, includeEditors = false) {
  try {
    const results = await waitForTabResponse(chrome.scripting.executeScript({
      target: { tabId, allFrames: true },
      args: [includeEditors],
      func: (includeEditors) => {
        if (includeEditors && (
          document.designMode === 'on' ||
          (document.activeElement?.isContentEditable && document.activeElement.innerText?.trim()) ||
          Array.from(document.querySelectorAll('textarea')).some((field) => field.value !== field.defaultValue)
        )) return true;
        return Array.from(document.forms).some((form) => {
          const submittedForms = globalThis.diaHibernateSubmittedForms;
          if (submittedForms?.has(form)) return submittedForms.get(form);
          return Array.from(form.elements).some((field) => {
            if (field.matches(':disabled')) return false;
            if (field instanceof HTMLInputElement) {
              if (['button', 'hidden', 'image', 'reset', 'submit'].includes(field.type)) return false;
              if (field.type === 'checkbox' || field.type === 'radio') {
                return field.checked !== field.defaultChecked;
              }
              return field.validity.badInput || field.value !== field.defaultValue;
            }
            if (field instanceof HTMLTextAreaElement) return field.value !== field.defaultValue;
            if (field instanceof HTMLSelectElement) {
              const options = Array.from(field.options);
              if (field.multiple) {
                return options.some((option) => option.selected !== option.defaultSelected);
              }
              let defaultIndex = options.findLastIndex((option) => option.defaultSelected);
              if (defaultIndex === -1 && field.size <= 1) {
                defaultIndex = options.findIndex((option) => !option.matches(':disabled'));
              }
              return field.selectedIndex !== defaultIndex;
            }
            return false;
          });
        });
      }
    }));
    return !results?.length || results.some((frame) => frame.result !== false);
  } catch (_) {
    return true;
  }
}

async function canSleepTab(tab, settings, url = tab?.url, parking = false) {
  if (!isTabEligibleForSleep(tab, settings, url)) return false;
  if (settings.protectFocusedSplitTabs && tab.splitViewId >= 0) {
    const focused = await chrome.tabs.query({
      active: true,
      windowId: tab.windowId,
      splitViewId: tab.splitViewId
    });
    if (focused.length) return false;
  }
  return (!settings.protectUnsavedForms && !parking) ||
    tab.status === 'unloaded' ||
    !await hasUnsavedFormChanges(tab.id, parking);
}

async function discardTab(tab, settings, url = tab.url) {
  if (shouldKeepTabsOffline(settings)) return false;
  let discarded;
  try {
    const current = await chrome.tabs.get(tab.id);
    if (current.active || (current.pendingUrl || current.url) !== url) return false;
    discarded = await chrome.tabs.discard(tab.id);
  } catch (_) {
    return false;
  }
  if (!discarded?.discarded) return false;
  await chrome.storage.session.set({
    [`recovery:${discarded.id ?? tab.id}`]: { url, discardedAt: Date.now() }
  }).catch((err) => console.warn('[DiaHibernate] Could not track discarded tab:', err));
  return true;
}

async function discardStartupTab(tab, settings) {
  if (!settings.enabled || !settings.discardTabsOnStartup) return;
  if (!Number.isInteger(tab.id) || tab.active || tab.discarded) return;

  const url = tab.pendingUrl || tab.url;
  if (!url) {
    startupTabsAwaitingUrl.add(tab.id);
    return;
  }
  if (!isParkedUrl(tab.url)) {
    await sleepSingleTab(tab, settings, false, url, false);
  }
}

function sleepingTabAppearance(settings) {
  return {
    titlePrefix: settings.markSleepingTabs ? `${settings.sleepingTabMark} ` : '',
    icon: settings.dimSleepingTabs ? SLEEPING_TAB_ICON : null
  };
}

async function applySleepingAppearanceBeforeDiscard(tabId, appearance) {
  try {
    const results = await waitForTabResponse(chrome.scripting.executeScript({
      target: { tabId },
      args: [appearance],
      func: ({ titlePrefix, icon }) => {
        const saved = globalThis.diaHibernateOriginalAppearance;
        if (!titlePrefix && !icon) {
          if (!saved) return;
          if (document.title === saved.markedTitle) document.title = saved.title;
          if (saved.icon?.isConnected) {
            saved.icon.remove();
            (document.head || document.documentElement).append(...saved.icons);
          }
          delete globalThis.diaHibernateOriginalAppearance;
          return;
        }
        if (document.visibilityState === 'visible') return;
        const original = globalThis.diaHibernateOriginalAppearance = { title: document.title };
        if (titlePrefix && !document.title.startsWith(titlePrefix)) {
          document.title = titlePrefix + document.title;
          original.markedTitle = document.title;
        }

        if (icon) {
          original.icons = Array.from(document.querySelectorAll('link[rel="icon"], link[rel="shortcut icon"]'));
          original.icons.forEach((el) => el.remove());
          const link = document.createElement('link');
          link.rel = 'icon';
          link.href = icon;
          (document.head || document.documentElement).appendChild(link);
          original.icon = link;
        }
      }
    }));
    if (!results || (!appearance.titlePrefix && !appearance.icon)) return;
    // Brief yield so Chromium commits the dimmed title/icon into the tab strip before discarding
    await new Promise((r) => setTimeout(r, 60));
  } catch (_) {
    // Non-scriptable tab or already unloading; safe to proceed with discard
  }
}

async function sleepSingleTab(tab, settings, allowParkActiveFallback, url = tab.url, decorate = true) {
  const parking = tab.active || settings.safeSleepMode;
  if (tab.active && (!allowParkActiveFallback || !settings.parkActiveTabInHiddenProfile)) return false;
  if (decorate && tab.status === 'loading') return false;
  if (!await canSleepTab(tab, settings, url, parking)) return false;

  if (parking) {
    if (!isWebUrl(tab.url)) return false;
    const current = await chrome.tabs.get(tab.id).catch(() => null);
    if (current?.url !== tab.url || current.pendingUrl || (!tab.active && current.active) ||
        shouldKeepTabsOffline(settings)) return false;
    const parkedUrl = await storeParkedPage({ url: tab.url, title: tab.title || tab.url, parkedAt: Date.now() });
    try {
      await chrome.tabs.update(tab.id, { url: parkedUrl });
      return true;
    } catch (_) {
      await chrome.storage.local.remove(parkedKey(parkedUrl));
      return false;
    }
  }

  const appearance = decorate ? sleepingTabAppearance(settings) : { titlePrefix: '', icon: null };
  const hasAppearance = appearance.titlePrefix || appearance.icon;
  if (hasAppearance) await applySleepingAppearanceBeforeDiscard(tab.id, appearance);
  const slept = await discardTab(tab, settings, url);
  if (!slept && hasAppearance) {
    await applySleepingAppearanceBeforeDiscard(tab.id, { titlePrefix: '', icon: null });
  }
  return slept;
}

async function storeParkedPage(page) {
  const url = `${PARKED_PAGE}?id=${crypto.randomUUID()}`;
  await chrome.storage.local.set({ [parkedKey(url)]: page });
  return url;
}

async function canHibernate(reason) {
  if (reason === 'manual-button') return true;
  const probe = await probeProfileVisibility();
  return reason === 'window-minimized' ? probe.allMinimized : probe.allHidden;
}

function isOtherExtension(ext) {
  return ext.type === 'extension' && ext.id !== chrome.runtime.id;
}

async function pauseOtherExtensions(settings, reason) {
  const { pausedExtensionIds } = await getPersistentState();
  const paused = new Set(pausedExtensionIds);
  if (!settings.pauseExtensionsInInactiveProfile || settings.pausableExtensionIds.length === 0) {
    return paused.size;
  }
  const allowed = new Set(settings.pausableExtensionIds);

  const all = await chrome.management.getAll();
  const toPause = all.filter(
    (item) =>
      isOtherExtension(item) &&
      item.enabled &&
      item.mayDisable !== false &&
      allowed.has(item.id)
  );

  for (const ext of toPause) {
    if (!await canHibernate(reason)) break;
    paused.add(ext.id);
    await chrome.storage.local.set({ pausedExtensionIds: [...paused] });
    try {
      await chrome.management.setEnabled(ext.id, false);
    } catch (err) {
      paused.delete(ext.id);
      await chrome.storage.local.set({ pausedExtensionIds: [...paused] });
      console.warn('[DiaHibernate] Could not pause extension', ext.id, err);
    }
  }
  return paused.size;
}

async function restorePausedExtensions(idsToRestore) {
  const { pausedExtensionIds: ids } = await getPersistentState();
  const remaining = [];
  let restored = 0;
  if (ids.length > 0) {
    const installed = new Map((await chrome.management.getAll()).map((ext) => [ext.id, ext]));
    for (const id of new Set(ids)) {
      const ext = installed.get(id);
      if (!ext || ext.enabled) continue;
      if (idsToRestore && !idsToRestore.includes(id)) {
        remaining.push(id);
        continue;
      }
      try {
        await chrome.management.setEnabled(id, true);
        restored++;
      } catch (err) {
        remaining.push(id);
        console.warn('[DiaHibernate] Could not re-enable extension', id, err);
      }
    }
  }
  await chrome.storage.local.set({
    pausedExtensionIds: remaining,
    ...(!idsToRestore && { isProfileHibernated: false, hibernatedAt: null, lastHibernateReason: null })
  });
  return { restoredExtensions: restored, pendingExtensions: remaining.length };
}

async function hibernateWholeProfile(reason) {
  const settings = await getSettings();
  const isManual = reason === 'manual-button';
  if (shouldKeepTabsOffline(settings) || !await canHibernate(reason)) {
    return { sleptCount: 0, pausedExtensionsCount: 0 };
  }
  const pausedExtensionsCount = await pauseOtherExtensions(settings, reason);
  if (!await canHibernate(reason)) {
    const restored = await restorePausedExtensions();
    return { sleptCount: 0, pausedExtensionsCount: restored.pendingExtensions };
  }
  const tabs = await chrome.tabs.query({});
  const results = await Promise.allSettled(tabs.map((tab) => sleepSingleTab(tab, settings, true)));
  for (const result of results) {
    if (result.status === 'rejected') console.warn('[DiaHibernate] Could not sleep tab:', result.reason);
  }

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
  const sleptCount = results.filter((result) => result.status === 'fulfilled' && result.value).length;
  return { sleptCount, pausedExtensionsCount };
}

async function sleepInactiveTabsNow(includeActive) {
  const settings = await getSettings();
  const tabs = await chrome.tabs.query({});
  let sleptCount = 0;

  for (const tab of tabs) {
    if (!includeActive && tab.active) continue;
    const ok = await sleepSingleTab(tab, settings, Boolean(includeActive));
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
  let restoration = { restoredExtensions: 0, pendingExtensions: 0 };
  if (pState.isProfileHibernated || pState.pausedExtensionIds.length > 0) {
    restoration = await restorePausedExtensions();
  }

  await updateBadge();
  return restoration;
}

async function resumeActiveParkedTab(tabId, domains) {
  if (!Number.isInteger(tabId)) return;
  const tab = await chrome.tabs.get(tabId).catch(() => null);
  if (!tab?.active || !isParkedUrl(tab.url)) return;
  const page = await getParkedPage(tab.url);
  if (!page || (domains && !isWhitelisted(page.url, domains))) return;
  if (domains && (await wakeProfile(tab.id)).pendingExtensions > 0) return;
  const key = parkedKey(tab.url);
  if (key) await chrome.storage.session.set({ [`resuming:${tab.id}`]: key });
  try {
    await chrome.tabs.update(tab.id, { url: page.url });
  } catch (err) {
    await chrome.storage.session.remove(`resuming:${tab.id}`);
    throw err;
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

async function recoverDiscardedTabIfBlank(tabId) {
  const key = `recovery:${tabId}`;
  const entry = (await chrome.storage.session.get(key))[key];
  if (!entry) return;
  const tab = await chrome.tabs.get(tabId).catch(() => null);
  if (!tab || tab.url !== entry.url || Date.now() - entry.discardedAt > 24 * 60 * 60 * 1000) {
    await chrome.storage.session.remove(key);
    return;
  }
  if (!tab.active || tab.discarded || tab.status !== 'complete' || tab.pendingUrl ||
      navigator.onLine === false || !isWebUrl(tab.url)) return;

  const results = await waitForTabResponse(chrome.scripting.executeScript({
    target: { tabId },
    func: () => {
      if (document.visibilityState !== 'visible') return null;
      if (document.documentElement) void document.documentElement.offsetHeight;
      window.dispatchEvent(new Event('resize'));
      return !document.body || (!document.body.textContent.trim() &&
        !document.body.childElementCount && !document.head?.childElementCount);
    }
  })).catch(() => null);
  const isBlank = results?.[0]?.result;
  if (typeof isBlank !== 'boolean') return;
  await chrome.storage.session.remove(key);
  if (isBlank) {
    const current = await chrome.tabs.get(tabId).catch(() => null);
    if (current?.active && current.url === entry.url && !current.pendingUrl && navigator.onLine !== false) {
      await chrome.tabs.reload(tabId, { bypassCache: true });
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
    } else {
      clearMinimizeSchedule();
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
    const focusedSplitIds = new Set(allTabs.filter((tab) => tab.active).map((tab) => tab.splitViewId));
    for (const key of Object.keys(timers.tabLastSeen)) {
      if (!liveIds.has(key)) delete timers.tabLastSeen[key];
    }

    let inactiveTabCount = 0;
    const idleTabs = [];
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
      }
      if (!isTabEligibleForSleep(tab, settings) ||
          (settings.protectFocusedSplitTabs && tab.splitViewId >= 0 && focusedSplitIds.has(tab.splitViewId))) {
        continue;
      }
      inactiveTabCount++;
      if (now - timers.tabLastSeen[key] >= thresholdMs) {
        idleTabs.push(tab);
      }
    }

    let tabsToSleep = inactiveTabCount - settings.inactiveTabLimit;
    if (tabsToSleep > 0) {
      idleTabs.sort((a, b) => timers.tabLastSeen[a.id] - timers.tabLastSeen[b.id]);
      for (const tab of idleTabs) {
        if (await sleepSingleTab(tab, settings, tab.active)) {
          timers.tabLastSeen[tab.id] = now;
          tabsToSleep--;
          if (tabsToSleep === 0) break;
        }
      }
    }

    await saveRuntimeTimers(timers);
    await updateBadge();
    return;
  }

  if (!probe.allHidden) {
    timers.profileLastVisibleAt = now;
    await saveRuntimeTimers(timers);
    await updateBadge();
    return;
  }

  // 3. Profile Space is hidden (user switched to another Space via Alt+1/2/3 or window covered/minimized)
  const allTabs = await chrome.tabs.query({});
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
    await saveSettings({});
    await updateBadge();
  });
});

chrome.management.onInstalled.addListener((ext) => {
  if (!isOtherExtension(ext)) return;
  updateStoredSettings((settings, knownIds) => {
    if (!settings.autoAddNewExtensions || knownIds.includes(ext.id)) return;
    const knownExtensionIds = [...knownIds, ext.id];
    if (ext.mayDisable === false || settings.pausableExtensionIds.includes(ext.id)) {
      return { knownExtensionIds };
    }
    return {
      knownExtensionIds,
      settings: { ...settings, pausableExtensionIds: [...settings.pausableExtensionIds, ext.id] }
    };
  }).catch((err) => console.error('[DiaHibernate] Could not update extension rules:', err));
});

chrome.management.onUninstalled.addListener((id) => {
  forgetPausedExtension(id);
  updateStoredSettings((settings, knownIds) => {
    if (settings.autoAddNewExtensions && knownIds.includes(id)) {
      return { knownExtensionIds: knownIds.filter((knownId) => knownId !== id) };
    }
  }).catch((err) => console.error('[DiaHibernate] Could not update extension rules:', err));
});

function forgetPausedExtension(id, checkEnabled = false) {
  enqueue(async () => {
    const state = await getPersistentState();
    if (state.pausedExtensionIds.includes(id) &&
        (!checkEnabled || (await chrome.management.get(id).catch(() => null))?.enabled)) {
      await chrome.storage.local.set({ pausedExtensionIds: state.pausedExtensionIds.filter((paused) => paused !== id) });
    }
  });
}

chrome.management.onEnabled.addListener((ext) => forgetPausedExtension(ext.id, true));

chrome.runtime.onStartup.addListener(() => {
  ensureAlarm();
  enqueue(async () => {
    const settings = await getSettings();
    if (settings.enabled && settings.discardTabsOnStartup) {
      startupDiscardUntil = Date.now() + STARTUP_DISCARD_WINDOW_MS;
      setTimeout(() => startupTabsAwaitingUrl.clear(), STARTUP_DISCARD_WINDOW_MS);
      const tabs = await chrome.tabs.query({ active: false });
      await Promise.all(tabs.map((tab) => discardStartupTab(tab, settings)));
    }
    const state = await getPersistentState();
    if (state.isProfileHibernated || state.pausedExtensionIds.length > 0) {
      await restorePausedExtensions();
    }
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
    startupTabsAwaitingUrl.delete(activeInfo.tabId);
    const tab = await chrome.tabs.get(activeInfo.tabId).catch(() => null);
    if (isParkedUrl(tab?.url) && await waitForTabResponse(notifyParkedTab(tab, true))) return;
    await wakeProfile(activeInfo.tabId);
    await recoverDiscardedTabIfBlank(activeInfo.tabId);
  });
});


chrome.tabs.onCreated.addListener((tab) => {
  enqueue(async () => {
    if (Date.now() < startupDiscardUntil && !tab.active && tab.openerTabId === undefined) {
      const current = await chrome.tabs.get(tab.id).catch(() => null);
      if (current && current.openerTabId === undefined) {
        await discardStartupTab(current, await getSettings());
      }
    }
    const timers = await getRuntimeTimers();
    timers.tabLastSeen[String(tab.id)] = Date.now();
    await saveRuntimeTimers(timers);

    if (tab.active) {
      const pState = await getPersistentState();
      if (pState.isProfileHibernated || pState.pausedExtensionIds.length > 0) {
        // Verify visibility before waking so background-created tabs in hidden Spaces don't wake the profile
        if (isWebUrl(tab.url) && await checkTabDomVisibility(tab.id) === true) {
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
    startupTabsAwaitingUrl.delete(tabId);
    await chrome.storage.session.remove([`resuming:${tabId}`, `recovery:${tabId}`]);
    const timers = await getRuntimeTimers();
    delete timers.tabLastSeen[String(tabId)];
    await saveRuntimeTimers(timers);
    await updateBadge();
  });
});

chrome.tabs.onUpdated.addListener((tabId, change, tab) => {
  if ((change.url || change.status === 'loading') && Date.now() < startupDiscardUntil) {
    enqueue(async () => {
      if (Date.now() >= startupDiscardUntil || !startupTabsAwaitingUrl.delete(tabId)) return;
      const tab = await chrome.tabs.get(tabId).catch(() => null);
      if (tab) {
        await discardStartupTab(tab, await getSettings());
        await updateBadge();
      }
    });
  }
  if (change.status === 'loading' && !tab.discarded) {
    enqueue(async () => {
      const timers = await getRuntimeTimers();
      timers.tabLastSeen[tabId] = Date.now();
      await saveRuntimeTimers(timers);
      if (tab.active && isWebUrl(tab.url) && Date.now() >= timers.manualHibernateGraceUntil) {
        const state = await getPersistentState();
        if ((state.isProfileHibernated || state.pausedExtensionIds.length > 0) &&
            await checkTabDomVisibility(tabId) === true) {
          await wakeProfile(tabId);
        }
      }
    });
  }
  if (change.status === 'complete' && tab.active) {
    enqueue(() => recoverDiscardedTabIfBlank(tabId));
  }
  if (!change.url || isParkedUrl(change.url)) return;
  enqueue(async () => {
    const resumeKey = `resuming:${tabId}`;
    const data = await chrome.storage.session.get(resumeKey);
    if (data[resumeKey]) {
      await chrome.storage.local.remove(data[resumeKey]);
      await chrome.storage.session.remove(resumeKey);
    }
  });
});

chrome.windows.onFocusChanged.addListener(() => {
  enqueue(runPeriodicCheck);
});

chrome.runtime.onMessage.addListener((msg, sender, sendResponse) => {
  if (sender.id !== chrome.runtime.id || !msg || typeof msg.type !== 'string') return false;
  const popup = sender.url === POPUP_PAGE && !sender.tab;
  const topFrame = sender.frameId === 0 && Number.isInteger(sender.tab?.id);
  const parked = topFrame && isParkedUrl(sender.url);

  if (msg.type === 'TAB_VISIBLE') {
    if (!topFrame || !isWebUrl(sender.url)) return false;
    enqueue(async () => {
      const tab = await chrome.tabs.get(sender.tab.id);
      if (tab.active && tab.url === sender.url && await checkTabDomVisibility(tab.id) === true &&
          Date.now() >= (await getRuntimeTimers()).manualHibernateGraceUntil) {
        await wakeProfile(tab.id);
      }
      sendResponse({ ok: true });
    });
    return true;
  }

  if (msg.type === 'GET_PARKED_PAGE') {
    if (!parked) return false;
    enqueue(async () => {
      const page = await getParkedPage(sender.url);
      const url = page && !parkedKey(sender.url) ? await storeParkedPage(page) : sender.url;
      const appearance = sleepingTabAppearance(await getSettings());
      sendResponse({ page, parkedUrl: url, tabId: sender.tab.id, appearance });
    });
    return true;
  }

  if (msg.type === 'WAKE_PROFILE') {
    if (!popup && !parked) return false;
    enqueue(async () => {
      const restoration = await wakeProfile(sender.tab?.id);
      const settings = await getSettings();
      let url;
      if (parked && restoration.pendingExtensions === 0 &&
          (msg.openPage === true || settings.autoReloadParkedTabOnSwitch)) {
        const page = await getParkedPage(sender.url);
        const key = parkedKey(sender.url);
        if (page && key) {
          await chrome.storage.session.set({ [`resuming:${sender.tab.id}`]: key });
        }
        url = page?.url;
      }
      if (popup && restoration.pendingExtensions === 0 && settings.autoReloadParkedTabOnSwitch) {
        await resumeActiveParkedTab(msg.activeTabId);
      }
      sendResponse({ ok: true, ...restoration, url });
    });
    return true;
  }

  if (!popup) return false;

  if (msg.type === 'GET_STATUS') {
    storageReady.then(async (ready) => {
      if (ready === false) throw new Error('Extension storage unavailable');
      const settings = await getSettings();
      const pState = await getPersistentState();
      const timers = await getRuntimeTimers();
      const tabs = await chrome.tabs.query({});
      const allExts = await chrome.management.getAll();
      const activeUrl = tabs.find((tab) => tab.id === msg.activeTabId)?.url;
      const activePage = isParkedUrl(activeUrl) ? await getParkedPage(activeUrl) : null;
      const sleepingTabs = tabs.filter((t) => t.discarded || isParkedUrl(t.url)).length;
      const otherExts = allExts
        .filter(isOtherExtension)
        .map((e) => ({ id: e.id, name: e.name, enabled: e.enabled, mayDisable: e.mayDisable !== false }));

      sendResponse({
        ok: true,
        settings,
        activeHost: getHostname(activePage?.url || activeUrl),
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
    }).catch((err) => {
      console.error('[DiaHibernate] Could not read status:', err);
      sendResponse({ ok: false });
    });
    return true;
  }

  if (msg.type === 'SAVE_SETTINGS') {
    if (Object.hasOwn(msg.settings || {}, 'sleepingTabMark') &&
        !isValidSleepingTabMark(msg.settings.sleepingTabMark)) {
      sendResponse({ ok: false, error: 'Enter one character or emoji' });
      return false;
    }
    saveSettings(msg.settings).then((updated) => {
      sendResponse({ ok: true, settings: updated });
      enqueue(async () => {
        const partial = validSettings(msg.settings);
        const current = await getSettings();
        const state = await getPersistentState();
        if ((partial.enabled === false && !current.enabled) ||
            (partial.pauseExtensionsInInactiveProfile === false && !current.pauseExtensionsInInactiveProfile)) {
          await restorePausedExtensions();
        } else if (partial.pausableExtensionIds) {
          const removed = state.pausedExtensionIds.filter((id) => !current.pausableExtensionIds.includes(id));
          if (removed.length) await restorePausedExtensions(removed);
        }
        if (partial.whitelistedDomains) {
          await resumeActiveParkedTab(msg.activeTabId, current.whitelistedDomains);
        }
        await updateBadge();
      });
    }).catch((err) => {
      console.error('[DiaHibernate] Could not save settings:', err);
      sendResponse({ ok: false });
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
