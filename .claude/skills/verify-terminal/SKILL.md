---
name: verify-terminal
description: Drive the real teaktree terminal (React + lightweight-charts web UI in apps/terminal) in headless Chrome to prove a change works — launch a private Vite instance, run a scripted user journey, capture screenshots and saved state. Use after changing the chart, drawings, position tools, trade-idea tabs, Settings, the script editor, indicators, the volume and market profiles, CVD or the trade tape, or to reproduce a UI bug.
---

# Verify teaktree terminal

The terminal runs in a browser today (Tauri comes later). Everything the user sees is one page at `/`. Prices are live from Binance's public hosts, so a run needs internet. All user data lives in the browser's `localStorage` under `teaktree.*` keys, so each drive uses a fresh browser context and starts from empty data.

Run every command from `apps/terminal`. The helper is `node .claude/skills/verify-terminal/scripts/verify.mjs` (below: `$V`).

## Launch

```sh
node .claude/skills/verify-terminal/scripts/verify.mjs launch
```

- It starts `vite --port 5180 --strictPort --bypass-lock`, detached, and prints `READY http://localhost:5180/ pid <n>` once the page answers with the teaktree title.
- It does not touch the user's own `npm run dev` on 5173. `--bypass-lock` lets the two run side by side. They don't share data, because `localStorage` is per port.
- To run a second instance, set `VERIFY_PORT` (for example `VERIFY_PORT=5181`) on every command. If the port is taken by something the harness didn't start, launch refuses.
- It runs `npm install` first when `node_modules` is missing.
- The Vite log is at `%TEMP%/teaktree-verify/vite-<port>.log`.

## Doctor

```sh
node .claude/skills/verify-terminal/scripts/verify.mjs doctor
```

It is read-only and exits 0 only when all of these hold:

- the recorded Vite pid is alive;
- something listens on the port;
- `GET /` returns teaktree;
- the instance was launched from this checkout;
- Chrome exists (`VERIFY_CHROME` overrides the path).

`drive` runs doctor first and stops if it fails. Run it yourself whenever something looks off.

## Drive

```sh
node .claude/skills/verify-terminal/scripts/verify.mjs drive .claude/skills/verify-terminal/journeys/<journey>.mjs
```

- A journey is an ES module: `export default async ({ page, ready, shot, check, sleep, storage, url, dir }) => {}`.
  - `ready()` opens the page and waits for the chart canvas plus 2.5 s for candles.
  - `shot(name)` saves a numbered PNG.
  - `check(name, ok, detail)` records PASS or FAIL.
  - `storage()` returns every `localStorage` key.
  - `page` is a Playwright page in headless Chrome at 1440×900. Set `VERIFY_HEADED=1` to watch it.
- `playwright-core` is installed once into `%TEMP%/teaktree-verify/driver`, never into the repo.
- The exit code is 0 only when every check passed. Console errors fail the run, except Chrome's closed-Binance-stream warnings on a pair or tab switch.
- Write throwaway journeys in your scratchpad and pass their path. Keep a journey in `journeys/` when it proves a feature in the map.

Stable handles to use:
- Buttons by `aria-label`: `Settings`, `Save this chart as a new idea`, `Search pairs. Current: …` (the pair input), `Rising candles: #26a69a` (the swatches), `<Tool>, shortcut <K>` (the left rail).
- Tabs by role: `.idea-tab button[role="tab"]`. Tab 0 is `Chart`, and each idea tab is titled with its pair, such as `BTCUSDT`.
- The keyboard shortcuts are printed in the bottom bar (`.statusbar`). Hover the chart before pressing a tool key.
- The drawing count is in `.statusbar .saved` (`N drawings · saved …`).
- Settings live under `localStorage["teaktree.settings"]` (`look`, `chartIndicators`, `layout`, `tape`, `volumeProfile`, `marketProfile`). The other keys are `teaktree.theme`, `teaktree.pair` and `teaktree.timeframe`.
- The trade tape is `.tape`: `.tape-pair`, `.tape-row` (`.buy`, `.sell`, `.big`), the `Big only` button in `.tape-bar`, and the input `Big trade value in <quote>`.

## Evidence

- Each drive writes to `%TEMP%/teaktree-verify/artifacts/<timestamp>-<journey>/`:
  - the numbered screenshots;
  - `report.txt`, with the PASS and FAIL lines;
  - `storage.json`, with all `localStorage` keys at the end.
- The helper prints the folder as `EVIDENCE <path>`. Cleanup never deletes it.
- Proof standards:
  - Drive the user path (keys, clicks, the search box), not React state or `localStorage` writes.
  - Screenshot the state before and after each action.
  - Check the saved value in `storage` as well as what is on screen.
  - Canvas drawings are not in the DOM. A count in the status bar does not prove the canvas is clean, so open the screenshots and look at them (Read the PNG).

## Cleanup

```sh
node .claude/skills/verify-terminal/scripts/verify.mjs stop
```

- It kills only the pid that this harness recorded (`taskkill /T /F`), then confirms the port is free.
- Never kill by process name. That would take down the user's own dev server on 5173.
- Evidence and the driver cache stay in `%TEMP%/teaktree-verify`.
- Run stop after failed iterations too.

## Feature map

Read [features/README.md](features/README.md) before you drive, then use the matching feature file as the recipe.

## Desktop app

After `npm run desktop:build`, drive the built `teaktree-terminal.exe` through WebView2's DevTools port:

```sh
node .claude/skills/verify-terminal/scripts/desktop.mjs
```

- It starts the app twice. It checks the window, live candles, a drawing and a setting saved as files in `%APPDATA%\com.andercompany.teaktree-terminal\`, the drawing coming back after a restart, and an exact volume profile inside the app.
- It refuses to run when that folder already holds drawings, ideas or scripts, and deletes the folder at the end. So never run it on a computer where the desktop app holds real work.
- Screenshots go to `%TEMP%/teaktree-verify/desktop/`. It kills the app's process tree when done.
- The exact volume profile has its own browser journey: `journeys/volume-exact.mjs`. Its status is on `.chart[data-volume-profile]`.
