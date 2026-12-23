'use strict';

(function () {
  const statusBadge = document.getElementById('statusBadge');
  const statusText = document.getElementById('statusText');
  const meterHeadline = document.getElementById('meterHeadline');
  const meterSub = document.getElementById('meterSub');
  const meterFillSleep = document.getElementById('meterFillSleep');
  const meterFillAwake = document.getElementById('meterFillAwake');
  const sleepingTabsVal = document.getElementById('sleepingTabsVal');
  const awakeTabsVal = document.getElementById('awakeTabsVal');

  const wakeBtn = document.getElementById('wakeBtn');
  const sleepTabsBtn = document.getElementById('sleepTabsBtn');
  const hibernateBtn = document.getElementById('hibernateBtn');

  const whitelistSiteBtn = document.getElementById('whitelistSiteBtn');
  const whitelistLabel = document.getElementById('whitelistLabel');
  const whitelistHost = document.getElementById('whitelistHost');

  const enabledToggle = document.getElementById('enabledToggle');
  const timerInput = document.getElementById('timerInput');
  const inactiveTabLimitInput = document.getElementById('inactiveTabLimitInput');
  const presetBtns = Array.from(document.querySelectorAll('.preset-btn'));
  const discardOnStartupToggle = document.getElementById('discardOnStartupToggle');
  const profileSwitchDelaySelect = document.getElementById('profileSwitchDelaySelect');
  const minimizeToggle = document.getElementById('minimizeToggle');
  const minimizeExtraRow = document.getElementById('minimizeExtraRow');
  const minimizeDelaySelect = document.getElementById('minimizeDelaySelect');

  const pauseExtsToggle = document.getElementById('pauseExtsToggle');
  const autoAddNewExtensionsCheckbox = document.getElementById('autoAddNewExtensionsCheckbox');
  const parkActiveToggle = document.getElementById('parkActiveToggle');
  const autoReloadToggle = document.getElementById('autoReloadToggle');
  const safeSleepToggle = document.getElementById('safeSleepToggle');
  const dimTabsToggle = document.getElementById('dimTabsToggle');
  const markTabsToggle = document.getElementById('markTabsToggle');
  const sleepingTabMarkInput = document.getElementById('sleepingTabMarkInput');
  const audibleToggle = document.getElementById('audibleToggle');
  const focusedSplitTabsToggle = document.getElementById('focusedSplitTabsToggle');
  const keepTabsOfflineToggle = document.getElementById('keepTabsOfflineToggle');
  const unsavedFormsToggle = document.getElementById('unsavedFormsToggle');
  const pinnedToggle = document.getElementById('pinnedToggle');

  const domainChipList = document.getElementById('domainChipList');
  const pausableExtensionList = document.getElementById('pausableExtensionList');
  const selectAllExtensionsBtn = document.getElementById('selectAllExtensionsBtn');
  const clearExtensionsBtn = document.getElementById('clearExtensionsBtn');
  const profileTipBanner = document.getElementById('profileTipBanner');
  const dismissTipBtn = document.getElementById('dismissTipBtn');
  const toast = document.getElementById('toast');

  const isExtensionRuntime =
    typeof chrome !== 'undefined' && chrome.runtime && Boolean(chrome.runtime.id);

  let currentSettings = null;
  let currentHost = '';
  let activeTabId;
  let eligibleExtensionIds = [];

  function showToast(msg) {
    toast.textContent = msg;
    setTimeout(() => {
      if (toast.textContent === msg) toast.textContent = '';
    }, 2200);
  }

  function highlightPresets(minutes) {
    presetBtns.forEach((btn) => {
      btn.classList.toggle('active', Number(btn.dataset.min) === Number(minutes));
    });
  }

  function renderDomainChips(domains) {
    domainChipList.innerHTML = '';
    const list = domains || [];
    if (list.length === 0) {
      const empty = document.createElement('span');
      empty.className = 'empty-note';
      empty.textContent = 'None added yet.';
      domainChipList.appendChild(empty);
      return;
    }

    list.forEach((domain) => {
      const chip = document.createElement('span');
      chip.className = 'domain-chip';

      const name = document.createElement('span');
      name.textContent = domain;

      const rm = document.createElement('button');
      rm.type = 'button';
      rm.className = 'chip-remove';
      rm.title = `Allow ${domain} to sleep`;
      rm.textContent = '\u00d7';
      rm.addEventListener('click', () => {
        const next = (currentSettings.whitelistedDomains || []).filter((d) => d !== domain);
        updateSettings({ whitelistedDomains: next }, `Removed ${domain}`);
      });

      chip.appendChild(name);
      chip.appendChild(rm);
      domainChipList.appendChild(chip);
    });
  }

  function renderPausableExtensions(extensions, pausableIds) {
    pausableExtensionList.innerHTML = '';
    const allowed = new Set(pausableIds);
    eligibleExtensionIds = (extensions || []).filter((ext) => ext.mayDisable).map((ext) => ext.id);
    selectAllExtensionsBtn.disabled = eligibleExtensionIds.every((id) => allowed.has(id));
    clearExtensionsBtn.disabled = allowed.size === 0;
    if (!extensions || extensions.length === 0) {
      const empty = document.createElement('div');
      empty.className = 'empty-note';
      empty.textContent = 'No other extensions in this profile.';
      pausableExtensionList.appendChild(empty);
      return;
    }

    extensions.forEach((ext) => {
      const row = document.createElement('label');
      row.className = 'ext-row';

      const lbl = document.createElement('span');
      lbl.textContent = ext.name;

      const cb = document.createElement('input');
      cb.type = 'checkbox';
      cb.className = 'ext-cb';
      cb.checked = allowed.has(ext.id);
      cb.disabled = !ext.mayDisable;
      cb.addEventListener('change', () => {
        const next = new Set(currentSettings.pausableExtensionIds);
        if (cb.checked) next.add(ext.id);
        else next.delete(ext.id);
        updateSettings({ pausableExtensionIds: Array.from(next) }, 'Updated extension rule');
      });

      row.appendChild(lbl);
      row.appendChild(cb);
      pausableExtensionList.appendChild(row);
    });
  }

  function findMatchingWhitelistRule(host, domains) {
    if (!host) return null;
    return (
      (domains || []).find((d) => {
        const clean = String(d).trim().toLowerCase();
        return clean && (host === clean || host.endsWith('.' + clean));
      }) || null
    );
  }

  function renderWhitelistPill() {
    if (!currentHost || !currentSettings) {
      whitelistSiteBtn.style.display = 'none';
      return;
    }
    whitelistSiteBtn.style.display = 'flex';
    whitelistHost.textContent = currentHost;

    const list = currentSettings.whitelistedDomains || [];
    const matchedRule = findMatchingWhitelistRule(currentHost, list);
    const isProtected = Boolean(matchedRule);
    whitelistSiteBtn.classList.toggle('protected', isProtected);
    whitelistLabel.textContent = isProtected
      ? matchedRule === currentHost
        ? 'Keeping site awake \u2713'
        : `Awake via ${matchedRule} \u2713`
      : 'Keep this site awake';
  }

  function renderStatus(resp) {
    if (!resp || !resp.ok) return;
    const { settings, state } = resp;
    currentSettings = settings;
    currentHost = resp.activeHost || '';

    const total = Math.max(0, state.totalTabs || 0);
    const sleeping = Math.max(0, state.sleepingTabs || 0);
    const awake = Math.max(0, state.awakeTabs || 0);
    const pausedExtsCount = (state.pausedExtensionIds || []).length;

    meterHeadline.textContent = `${sleeping} of ${total} ${total === 1 ? 'tab' : 'tabs'} asleep`;
    if (pausedExtsCount > 0 && !state.isProfileHibernated) {
      meterSub.textContent = `${pausedExtsCount} extensions still paused`;
    } else if (pausedExtsCount > 0) {
      meterSub.textContent = `${pausedExtsCount} ext paused`;
    } else if (!settings.enabled) {
      meterSub.textContent = 'Auto-sleep off';
    } else {
      meterSub.textContent = `${settings.timerMinutes || 5}m timer`;
    }

    const sleepPct = total > 0 ? Math.round((sleeping / total) * 100) : 0;
    const awakePct = total > 0 ? 100 - sleepPct : 100;
    meterFillSleep.style.width = `${sleepPct}%`;
    meterFillAwake.style.width = `${awakePct}%`;
    meterFillSleep.style.display = sleepPct === 0 ? 'none' : 'block';
    meterFillAwake.style.display = awakePct === 0 ? 'none' : 'block';

    sleepingTabsVal.textContent = `${sleeping} sleeping`;
    awakeTabsVal.textContent = `${awake} awake`;

    if (!settings.enabled) {
      statusText.textContent = 'Paused';
      statusBadge.className = 'state-pill state-paused';
    } else if (state.isProfileHibernated) {
      statusText.textContent = 'Asleep';
      statusBadge.className = 'state-pill state-asleep';
    } else {
      statusText.textContent = 'Awake';
      statusBadge.className = 'state-pill state-awake';
    }

    const needWake = state.isProfileHibernated || pausedExtsCount > 0;
    wakeBtn.style.display = needWake ? 'block' : 'none';
    sleepTabsBtn.style.display = needWake ? 'none' : 'block';
    hibernateBtn.style.display = needWake ? 'none' : 'block';

    enabledToggle.checked = Boolean(settings.enabled);
    timerInput.value = String(settings.timerMinutes || 5);
    inactiveTabLimitInput.value = String(settings.inactiveTabLimit);
    highlightPresets(settings.timerMinutes || 5);

    discardOnStartupToggle.checked = Boolean(settings.discardTabsOnStartup);
    profileSwitchDelaySelect.value = String(settings.profileSwitchDelaySeconds);
    minimizeToggle.checked = Boolean(settings.hibernateOnMinimize);
    minimizeExtraRow.classList.toggle('dimmed', !settings.hibernateOnMinimize);
    minimizeDelaySelect.value = String(settings.minimizeDelaySeconds || 30);

    pauseExtsToggle.checked = Boolean(settings.pauseExtensionsInInactiveProfile);
    autoAddNewExtensionsCheckbox.checked = Boolean(settings.autoAddNewExtensions);
    parkActiveToggle.checked = Boolean(settings.parkActiveTabInHiddenProfile);
    autoReloadToggle.checked = Boolean(settings.autoReloadParkedTabOnSwitch);
    safeSleepToggle.checked = Boolean(settings.safeSleepMode);
    dimTabsToggle.checked = settings.dimSleepingTabs !== false;
    markTabsToggle.checked = Boolean(settings.markSleepingTabs);
    sleepingTabMarkInput.value = settings.sleepingTabMark;
    sleepingTabMarkInput.disabled = !settings.markSleepingTabs;
    audibleToggle.checked = Boolean(settings.protectAudibleTabs);
    focusedSplitTabsToggle.checked = Boolean(settings.protectFocusedSplitTabs);
    keepTabsOfflineToggle.checked = Boolean(settings.keepTabsAwakeOffline);
    unsavedFormsToggle.checked = Boolean(settings.protectUnsavedForms);
    pinnedToggle.checked = !settings.sleepPinnedTabs;

    profileTipBanner.style.display = settings.dismissedProfileTip ? 'none' : 'flex';

    renderWhitelistPill();
    renderDomainChips(settings.whitelistedDomains);
    renderPausableExtensions(state.extensions, settings.pausableExtensionIds);
  }

  function refreshStatus() {
    chrome.runtime.sendMessage({ type: 'GET_STATUS', activeTabId }, (resp) => {
      void chrome.runtime.lastError;
      renderStatus(resp);
    });
  }

  function updateSettings(partial, toastMessage) {
    chrome.runtime.sendMessage({ type: 'SAVE_SETTINGS', settings: partial, activeTabId }, (resp) => {
      void chrome.runtime.lastError;
      if (resp && resp.ok) {
        currentSettings = resp.settings;
        showToast(toastMessage || 'Saved');
      } else {
        showToast(resp?.error || 'Could not save settings');
      }
      refreshStatus();
    });
  }

  if (!isExtensionRuntime) {
    renderStatus({
      ok: true,
      activeHost: 'github.com',
      settings: {
        enabled: true,
        timerMinutes: 5,
        inactiveTabLimit: 0,
        discardTabsOnStartup: false,
        profileSwitchDelaySeconds: 30,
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
        dismissedProfileTip: true,
        protectAudibleTabs: true,
        protectFocusedSplitTabs: false,
        keepTabsAwakeOffline: false,
        protectUnsavedForms: false,
        sleepPinnedTabs: false,
        whitelistedDomains: ['localhost'],
        pausableExtensionIds: []
      },
      state: {
        isProfileHibernated: false,
        pausedExtensionIds: [],
        totalTabs: 8,
        sleepingTabs: 6,
        awakeTabs: 2,
        extensions: []
      }
    });
  } else {
    chrome.tabs.query({ active: true, currentWindow: true }, (tabs) => {
      activeTabId = tabs?.[0]?.id;
      refreshStatus();
    });
  }

  dismissTipBtn.addEventListener('click', () => {
    profileTipBanner.style.display = 'none';
    if (isExtensionRuntime) {
      updateSettings({ dismissedProfileTip: true }, 'Tip dismissed');
    }
  });

  enabledToggle.addEventListener('change', () =>
    updateSettings(
      { enabled: enabledToggle.checked },
      enabledToggle.checked ? 'Auto-sleep enabled' : 'Auto-sleep paused'
    )
  );

  timerInput.addEventListener('change', () => {
    const val = Math.max(1, Math.min(240, parseInt(timerInput.value, 10) || 5));
    timerInput.value = String(val);
    updateSettings({ timerMinutes: val }, `Sleep timer set to ${val}m`);
  });

  inactiveTabLimitInput.addEventListener('change', () => {
    const limit = inactiveTabLimitInput.value === '' && !inactiveTabLimitInput.validity.badInput
      ? 0
      : inactiveTabLimitInput.valueAsNumber;
    if (!Number.isSafeInteger(limit) || limit < 0) {
      inactiveTabLimitInput.value = String(currentSettings?.inactiveTabLimit ?? 0);
      showToast('Enter a non-negative whole number');
      return;
    }
    updateSettings({ inactiveTabLimit: limit });
  });

  presetBtns.forEach((btn) => {
    btn.addEventListener('click', () => {
      const val = Number(btn.dataset.min) || 5;
      timerInput.value = String(val);
      updateSettings({ timerMinutes: val }, `Sleep timer set to ${val}m`);
    });
  });

  discardOnStartupToggle.addEventListener('change', () =>
    updateSettings({ discardTabsOnStartup: discardOnStartupToggle.checked })
  );

  profileSwitchDelaySelect.addEventListener('change', () =>
    updateSettings({ profileSwitchDelaySeconds: Number(profileSwitchDelaySelect.value) })
  );

  minimizeToggle.addEventListener('change', () => {
    minimizeExtraRow.classList.toggle('dimmed', !minimizeToggle.checked);
    updateSettings({ hibernateOnMinimize: minimizeToggle.checked });
  });

  minimizeDelaySelect.addEventListener('change', () =>
    updateSettings({ minimizeDelaySeconds: Number(minimizeDelaySelect.value) || 30 })
  );

  pauseExtsToggle.addEventListener('change', () =>
    updateSettings({ pauseExtensionsInInactiveProfile: pauseExtsToggle.checked })
  );
  autoAddNewExtensionsCheckbox.addEventListener('change', () =>
    updateSettings({ autoAddNewExtensions: autoAddNewExtensionsCheckbox.checked })
  );
  selectAllExtensionsBtn.addEventListener('click', () =>
    updateSettings({ pausableExtensionIds: eligibleExtensionIds }, 'Selected all eligible extensions')
  );
  clearExtensionsBtn.addEventListener('click', () =>
    updateSettings({ pausableExtensionIds: [] }, 'Cleared extension selection')
  );
  parkActiveToggle.addEventListener('change', () =>
    updateSettings({ parkActiveTabInHiddenProfile: parkActiveToggle.checked })
  );
  autoReloadToggle.addEventListener('change', () =>
    updateSettings({ autoReloadParkedTabOnSwitch: autoReloadToggle.checked })
  );
  safeSleepToggle.addEventListener('change', () =>
    updateSettings(
      { safeSleepMode: safeSleepToggle.checked },
      safeSleepToggle.checked ? 'Safe sleep enabled' : 'Using native tab discard'
    )
  );
  dimTabsToggle.addEventListener('change', () =>
    updateSettings({ dimSleepingTabs: dimTabsToggle.checked })
  );
  markTabsToggle.addEventListener('change', () =>
    updateSettings({ markSleepingTabs: markTabsToggle.checked })
  );
  sleepingTabMarkInput.addEventListener('change', () =>
    updateSettings({ sleepingTabMark: sleepingTabMarkInput.value.trim() || sleepingTabMarkInput.placeholder })
  );
  sleepingTabMarkInput.addEventListener('keydown', (event) => {
    if (event.key === 'Enter' && !event.isComposing) sleepingTabMarkInput.blur();
  });
  audibleToggle.addEventListener('change', () =>
    updateSettings({ protectAudibleTabs: audibleToggle.checked })
  );
  focusedSplitTabsToggle.addEventListener('change', () =>
    updateSettings({ protectFocusedSplitTabs: focusedSplitTabsToggle.checked })
  );
  keepTabsOfflineToggle.addEventListener('change', () =>
    updateSettings({ keepTabsAwakeOffline: keepTabsOfflineToggle.checked })
  );
  unsavedFormsToggle.addEventListener('change', () =>
    updateSettings({ protectUnsavedForms: unsavedFormsToggle.checked })
  );
  pinnedToggle.addEventListener('change', () =>
    updateSettings({ sleepPinnedTabs: !pinnedToggle.checked })
  );

  sleepTabsBtn.addEventListener('click', () => {
    chrome.runtime.sendMessage({ type: 'SLEEP_INACTIVE_TABS_NOW' }, (resp) => {
      void chrome.runtime.lastError;
      const n = resp && typeof resp.sleptCount === 'number' ? resp.sleptCount : 0;
      showToast(n > 0 ? `Put ${n} other ${n === 1 ? 'tab' : 'tabs'} to sleep` : 'All other tabs already asleep');
      refreshStatus();
    });
  });

  hibernateBtn.addEventListener('click', () => {
    chrome.runtime.sendMessage({ type: 'HIBERNATE_PROFILE_NOW' }, (resp) => {
      void chrome.runtime.lastError;
      if (resp && resp.ok) {
        showToast(`Profile asleep (${resp.sleptCount} tabs, ${resp.pausedExtensionsCount} exts)`);
        refreshStatus();
      }
    });
  });

  wakeBtn.addEventListener('click', () => {
    chrome.runtime.sendMessage({ type: 'WAKE_PROFILE', activeTabId }, (resp) => {
      void chrome.runtime.lastError;
      if (!resp?.ok) {
        showToast('Could not wake profile');
      } else if (resp.pendingExtensions > 0) {
        showToast(`${resp.pendingExtensions} extensions still paused`);
      } else {
        const n = resp.restoredExtensions;
        showToast(n > 0 ? `Profile awake (${n} extensions restored)` : 'Profile awake');
      }
      refreshStatus();
    });
  });

  whitelistSiteBtn.addEventListener('click', () => {
    if (!currentHost || !currentSettings) return;
    const domains = currentSettings.whitelistedDomains || [];
    const matchedRule = findMatchingWhitelistRule(currentHost, domains);
    let next;
    let msg;
    if (matchedRule) {
      next = domains.filter((d) => d !== matchedRule);
      msg = `${matchedRule} can sleep again`;
    } else {
      next = Array.from(new Set([...domains, currentHost]));
      msg = `Keeping ${currentHost} awake`;
    }
    updateSettings({ whitelistedDomains: next }, msg);
  });
})();
