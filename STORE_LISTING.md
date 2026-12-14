# Chrome Web Store Submission Reference

Use these copy-paste fields when submitting **Dia Hibernate** on the Chrome Web Store Developer Dashboard.

## Privacy Policy URL
`https://github.com/knowprasad/dia-hibernate/blob/main/PRIVACY.md`

## Single Purpose Description
Automatically puts inactive browser tabs and hidden background profiles (such as Dia Browser's single-window `Alt+1`/`2`/`3` Spaces) to sleep to save mobile data and RAM without closing tabs.

## Permission Justifications

- **`tabs`**: Required to inspect tab state (`active`, `audible`, `pinned`, `discarded`, `url`, `title`) and put inactive tabs to sleep via `chrome.tabs.discard()`, or park a hidden profile's active tab on the local offline `parked.html` page.
- **`storage`**: Required to keep preferences, parked tab URLs and titles, and pending extension restorations locally across service worker restarts.
- **`alarms`**: Required to schedule a lightweight 30-second Manifest V3 check to evaluate tab and hidden-profile inactivity timers without keeping a persistent background page open.
- **`management`**: Required for the optional "Pause selected extensions in hidden profiles" feature. Users explicitly select which extensions can pause. On return, Dia Hibernate restores those it paused.
- **`scripting` & host permission `<all_urls>`**: Checks `document.visibilityState` to distinguish visible and hidden Spaces in Dia. It can also replace the favicon with a local crescent and prefix the title before discarding a tab.
- **Remote Code**: No remote code is used. All HTML, CSS, and JavaScript are bundled locally inside the extension package.
