# Privacy Policy — Dia Hibernate

**Last updated:** December 2026

**Dia Hibernate** is built to run **100% locally** inside your browser.

## Data Collection
- **We do not collect, transmit, sell, or share any personal data.**
- **Zero analytics, zero telemetry, zero tracking, and zero external network requests.**
- Settings, selected and paused extension IDs, and parked tab URLs and titles are stored locally via `chrome.storage.local` and `chrome.storage.session`. Parked tab addresses use an opaque identifier so the original address can be restored across browser restarts.
- When automatic selection is enabled, installed extension IDs are stored locally to distinguish new installs from updates.
- When form protection is enabled, form fields are checked in the page for unsaved changes. Only the result of that check is sent to the extension worker. Form values stay in the page.

## Permissions Used & Why
- **`tabs`**: Reads tab URLs/titles/audible/pinned/discarded states locally to put inactive tabs to sleep (`chrome.tabs.discard`) and park hidden Spaces' active tabs without closing them.
- **`storage`**: Saves preferences, parked tab details, and the IDs of paused extensions locally so pending restorations can be retried.
- **`alarms`**: Runs a lightweight periodic timer in the Manifest V3 service worker to check idle tab durations.
- **`management`**: Temporarily pauses only extensions you select when extension pausing is enabled, and restores them when you return.
- **`scripting` & `<all_urls>`**: Checks actual `document.visibilityState` to detect which single-window Dia Space (`Alt+1`/`2`/`3`) is visible, and optionally marks sleeping tab icons and titles locally without fetching icons.

## Contact
If you have questions or want to inspect the source code, visit the public repository:  
https://github.com/knowprasad/dia-hibernate
