# teaktree terminal

A free, open-source charting terminal. Live candles, drawing tools, and your drawings stay on your own computer. No account, no tracking, no paywall.

**Status:** runs in a browser and as a Windows desktop app (Tauri). In the desktop app your work is kept as files on your computer. Market data still comes from Binance inside the screen; moving it into the Rust engine comes next.

## Run it

Needs Node 24. The desktop app also needs Rust (rustup) and, on Windows, the Visual Studio "Desktop development with C++" workload.

```sh
npm install
npm run dev            # in a browser: open http://localhost:5173
npm run desktop        # the desktop app, in its own window
npm test               # screen and engine tests
npm run test:rust      # Rust file-storage tests
npm run build          # typecheck + production build of the screen
npm run desktop:build  # teaktree-terminal.exe and an installer in src-tauri/target/release/
```

## What works

- Any Binance spot pair with its full name (BTC/USDT · Bitcoin). Search by code or name: `eth`, `sol/usdt`, `bitcoin`.
- Timeframes 1m, 5m, 15m, 1h, 4h, 1D, 1W. Older candles load as you scroll left; the newest candle updates live.
- Drawing tools: trendline, horizontal line, rectangle. Click to select, drag the body to move, drag an end to stretch.
- Drawings are saved per pair, survive a restart, and can be exported or imported as a JSON file (menu `⋯`).
- Volume profile (`B`): volume at each price over the candles on screen, with POC and value area. Exact, from every trade, when up to 300,000 trades are on screen (1m and most 5m charts). With more, it is an estimate: each candle's volume is spread evenly over its high–low range. The top right of the chart says which one you see.
- Market profile (`M`): one letter per half hour for each UTC day, with POC, value area and initial balance. On 1m – 1h charts.
- Order flow: CVD (cumulative volume delta, from each candle's taker buy volume) in one click from the menu, and a live trade tape (`Shift+T`) with big trades highlighted.
- Dark and light mode, in the teaktree look.

The source label in the top bar always says where prices come from and how fresh they are.

## Keyboard

Every shortcut is listed in the bar at the bottom of the screen.

| Key | Does |
|---|---|
| `/` or `Ctrl+K` | Search pairs |
| `1` – `7` | Timeframe 1m … 1W |
| `V` | Select and move |
| `T` / `H` / `R` | Trendline / horizontal line / rectangle |
| `B` | Volume profile on or off |
| `M` | Market profile on or off (1m – 1h charts) |
| `Shift+T` | Trade tape, open or close |
| `P` | Properties of the selected drawing |
| `1` – `6` (in properties) | Colour |
| `W` / `D` (in properties) | Line width / solid or dashed |
| `O`, `Enter`, `Esc` or a click | Done |
| `Del` | Delete the selected drawing |
| `Esc` | Cancel, or deselect |

Fast flow: `R`, click, click, `P`, `4`, `O` draws a red rectangle. The next shape keeps the same style.

## How it is built

| Part | Where | Notes |
|---|---|---|
| Engine (seam 1) | `src/engine/` | The command list the screen uses for all data and files: pairs, candles, live updates, trades, load and save drawings, ideas, scripts and settings. `web.ts` keeps files in browser storage; `desktop.ts` keeps them on disk through the Rust side. Contract tests run it against a fake Binance. |
| Desktop app | `src-tauri/` | Tauri 2. `src/files.rs` keeps one JSON file per pair, idea and script, plus `settings.json`, in `%APPDATA%\com.andercompany.teaktree-terminal\`. Writes go to a temporary file that then replaces the old one. It only moves text; the screen's parsers decide what a file means. The window may reach Binance's market-data hosts and nothing else. |
| Exact volume profile | `src/profile/history.ts` | Real trades in pages of 1,000, six at a time, kept in memory (up to 800 pages) across pairs; at most 300 pages for one view. |
| Market data | `src/data/` | `MarketSource` is the boundary every source plugs into: candles (with taker buy volume) and trades. Binance uses its free public market-data hosts. |
| Trade tape | `src/tape/` | The newest 500 trades and the newest 500 big ones, joined by trade id; drawn once per animation frame. |
| Drawing logic (seam 2) | `src/drawings/tools.ts` | A pure reducer: clicks and keys in, drawings out. Tested. |
| Drawing file format | `src/drawings/model.ts` | Time + price points with a format version, independent of the chart library. |
| Painting drawings | `src/chart/DrawingsLayer.ts` | A lightweight-charts series primitive. |
| Profiles | `src/profile/`, `src/chart/ProfileLayer.ts` | Volume profile and market profile as pure functions over candles (tested); the layer paints them, like the drawings. |
| Asset names | `src/data/asset-names.json` | Shipped with the app. Refresh before a release: `node scripts/update-asset-names.mjs`. |
| Screen | `src/components/`, `src/App.tsx`, `src/theme.ts` | React, teaktree design tokens. |

In the browser, drawings are kept in browser storage. The desktop app keeps one JSON file per pair in the OS app-data folder, in the same format, so an exported file opens in either.

## Licence

GNU GPL v3, see [LICENSE](LICENSE).

## Credits

- Charts: TradingView Lightweight Charts™. Copyright (c) 2025 TradingView, Inc. https://www.tradingview.com/ (Apache License 2.0).
- Market data and asset names: Binance public data.
- Fonts: Instrument Sans, Geist Mono, IBM Plex Mono (SIL Open Font License 1.1).
- React (MIT), Vite (MIT), Tauri (MIT or Apache License 2.0).
