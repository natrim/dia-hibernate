# Dia Hibernate

**Put idle tabs and hidden profiles to sleep in Dia without closing your tabs.** Switch between Spaces with `Alt+1`, `Alt+2`, or `Alt+3` and let Dia Hibernate sleep the tabs and selected extensions in the profile you left.

*(Also works great on **Arc, Google Chrome, Brave, Microsoft Edge, and Vivaldi**!)*

<img src="assets/preview.png" width="348" alt="Dia Hibernate popup with tab status, manual sleep buttons, the idle tab timer, and four collapsible settings sections">

---

## Install in 30 Seconds (No Coding Required)

1. Download **`DiaHibernate.zip`** from [**Releases**](https://github.com/knowprasad/dia-hibernate/releases) and extract it to a permanent folder (e.g., `C:\DiaHibernate` or `Documents\DiaHibernate`) — **or** clone this repository:
   ```powershell
   git clone https://github.com/knowprasad/dia-hibernate.git
   ```
   *(Important: Keep this folder where you extract it — Dia loads the extension directly from there.)*
2. In Dia, open **`dia://extensions`** (or **`chrome://extensions`** in Chrome/Brave/Edge/Arc).
3. Turn **Developer mode** ON (top-right switch).
4. Click **Load unpacked** and select your `DiaHibernate` folder.
5. **Using multiple profiles (`Alt+1`, `Alt+2`, `Alt+3`)?** Switch to each profile and click **Load unpacked** → select the same folder once per profile so each profile manages itself automatically.
6. Pin the crescent-moon **Dia Hibernate** icon to your toolbar for 1-click controls.

---

## Popup settings

| Section | What it controls |
|---|---|
| Main panel | **Sleep after inactivity** applies to eligible background tabs in the profile you're using. It defaults to 5 minutes and accepts 1–240 minutes. **When inactive tabs exceed** keeps up to that many eligible tabs awake. Set it to `0` to use the timer alone. |
| **Profiles & startup** | **Wait after switching profiles** controls when eligible tabs and selected extensions go to sleep in the profile you leave. Choose 10 seconds, 30 seconds (default), 1 minute, or 5 minutes. Minimization has its own switch and delay. **Sleep background tabs at startup** puts eligible restored tabs to sleep as the browser opens. |
| **Keep tabs awake** | Pinned tabs and tabs playing audio are protected by default. Enable additional protection for focused split views, offline browsing, or unsubmitted forms. Use **Keep this site awake** in the main panel to add a site exception. |
| **Extensions** | Turn on **Pause selected extensions in hidden profiles** and choose which extensions can pause. Pausing is off by default. **Auto-add newly installed extensions** adds eligible new extensions to the list. |
| **Sleeping tab appearance** | Dim sleeping tab icons or mark their titles. The title mark defaults to `☾` and can be any single character or emoji. |

<img src="assets/profile-settings.png" width="348" alt="Profiles and startup settings expanded, showing the independent profile-switch and minimize delays, startup sleep, active-tab parking, and Safe Sleep">

**Sleep other tabs** puts eligible inactive tabs to sleep immediately. **Sleep whole profile** also applies the active-tab parking and extension rules. Each installed profile has its own settings.

## Safe Sleep and waking tabs

By default, Dia Hibernate uses the browser's native discard for eligible background tabs. Turning on **Safe sleep for background tabs** under **Profiles & startup** replaces those pages with a local sleeping card. Parking checks for unsaved form or editor changes before replacing the page. **Sleep active tab in hidden profiles** separately controls parking the active tab.

Turn off **Reload automatically on return** to leave parked tabs on their sleeping cards until you restore them. Select **Wake & open page** or press `Enter` to open the original page. If an extension fails to resume, the card offers a retry before opening the page.

<img src="assets/parked-tab.png" width="560" alt="Local sleeping card for a parked tab showing its original title and address and a Wake and open page button">

---

## Toolbar Badge Guide

| Badge | Meaning |
|---|---|
| **`6`** (number) | Six tabs in this profile are discarded or parked |
| **`ZZZ`** | The profile is asleep. Selected extensions may also be paused. |
| **`OFF`** | Automatic sleeping is paused for this profile |
| *(blank)* | All loaded tabs in this profile are currently awake |

---

## FAQ

**Does "discard" / sleeping close my tabs?**  
**No.** Sleeping tabs stay in the sidebar. A discarded tab reloads when selected. A parked tab shows a local card that can reopen the original page.

**Why does Dia Hibernate say `8` tabs when I see `22` tabs in my Dia sidebar?**  
Dia Hibernate counts the tabs managed by Chromium in the current profile, including discarded and parked tabs. Dia's sidebar can also show entries that it has yet to open as Chromium tabs.

## License

[MIT](LICENSE)
