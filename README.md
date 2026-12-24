# Dia Hibernate

**Put idle tabs and hidden background profiles (`Alt+1` / `Alt+2` / `Alt+3`) to sleep in Dia Browser — save mobile data and gigabytes of RAM without ever closing a single tab.**

*(Also works great on **Arc, Google Chrome, Brave, Microsoft Edge, and Vivaldi**!)*

![Dia Hibernate Preview](assets/preview.png)

---

## Why Standard Tab Sleepers Miss Half the Problem in Dia

In **Dia Browser**, multiple profiles run as **Spaces inside a single browser window** (`Alt+1`, `Alt+2`, `Alt+3`):
1. Switching away from a profile with `Alt+2` does **not** close or minimize it — all of your profiles stay mounted in RAM simultaneously.
2. **Extensions never sleep** in hidden profiles (15–20 extensions across 3 profiles easily burn 450–650 MB of RAM and poll the network in the background).
3. Each hidden Space keeps its **last-selected active tab** (`tab.active = true`) alive, and Chromium's built-in Memory Saver skips tabs with active WebSockets, feeds, or media hooks.

**Dia Hibernate** detects Space visibility (`document.visibilityState`), puts idle tabs to sleep, marks sleeping tabs (`☾`), and parks hidden Spaces' active tabs on an offline card. It can also pause extensions you select in hidden profiles and restore them when you return.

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

## Features at a Glance

- **5-Minute Default Sleep Timer** (`1m` · `5m` · `10m` · `15m` · `30m` presets or any custom `1–240` min value per profile).
- **Inactive Tab Limit:** Set **When inactive tabs exceed** to keep up to that many eligible background tabs loaded during regular inactivity checks. Only the longest-idle tabs past the timer can be put to sleep. Set the limit to `0` to use the timer alone.
- **Sleep Background Tabs at Startup:** Enable this switch in the popup to discard eligible inactive tabs as the browser restores them. Tabs stay in place and load when selected. Existing tab protections apply, including pinned tabs by default. Some tabs may begin loading before the browser lets the extension discard them.
- **Sleeping Tab Appearance:** Control icon dimming and title marking independently in **Sleeping tab appearance**. The title mark defaults to `☾` and accepts a custom character or emoji. Dimmed icons use a local crescent.
- **Safe Sleep:** Enable **Safe sleep for background tabs** to park idle tabs on a local page. This avoids native discards that can sometimes return a blank page. Parking checks for unsaved form and editor changes.
- **Full Background Profile Hibernation:** Switching away from a Space (`Alt+1/2/3`) sleeps eligible tabs, including the active tab, after the **Wait after switching profiles** delay under **Profiles & startup** (`10s` / `30s` / `1m` / `5m`, defaults to `30s`). Enable pausing and choose which extensions to pause under **Extensions**. If an extension fails to resume, the parked tab keeps its wake button available so you can retry before reopening the page.
- **Auto-add Newly Installed Extensions:** Enable this checkbox below **Extensions allowed to pause** to add eligible extensions you install later. Your existing selections stay in place, and the extension pausing switch still controls when those rules apply.
- **Sleep When Minimized:** Optional trigger (`10s` / `30s` / `1m` / `5m` delay) when minimizing the browser. Restoring from the taskbar wakes **only** your visible profile while other profiles stay asleep.
- **Extra Hotspot Data-Saver Mode:** Turn off *Reload automatically on return* under **Profiles & startup** so switching Spaces won't reload heavy pages until you press `Enter` or click **Wake & open page**.
- **Smart Protections:** Never closes tabs, protects tabs playing audio/calls by default, and includes a 1-click **Keep this site awake** button.
- **Keep Tabs Awake:** Turn on protection for focused split views, offline browsing, or unsubmitted HTML forms in **Keep tabs awake**. Split view protection requires browser support for the Split View API. The offline rule uses the browser's network status, and sites that save forms in place may stay protected until their fields reset or the page changes.

---

## Toolbar Badge Guide

| Badge | Meaning |
|---|---|
| **`6`** (number) | `6` tabs in this profile are currently asleep (0 data, ~0 RAM) |
| **`ZZZ`** | Entire profile is asleep (tabs + background extensions paused) |
| **`OFF`** | Automatic sleeping is paused for this profile |
| *(blank)* | All loaded tabs in this profile are currently awake |

---

## FAQ

**Does "discard" / sleeping close my tabs?**  
**Never.** Every tab stays in its exact slot in your sidebar with its title, icon, and back/forward history intact — it simply unloads the background memory process and cuts open network sockets until you click it again.

**Why does Dia Hibernate say `8` tabs when I see `22` tabs in my Dia sidebar?**  
Dia keeps older sidebar tabs in a lightweight native database (`tabs.db`) without loading them into Chromium until you click them. Those other ~14 tabs are **already completely unloaded** (0 RAM, 0 data). Dia Hibernate counts and manages the live tabs actually loaded in memory.

## License

[MIT](LICENSE)
