# teaktree terminal

A free, open-source charting terminal. Live candles, drawing tools, and your drawings stay on your own computer. No account, no tracking, no paywall.

**Status:** prototype of the screen, running in a browser. The desktop app (Tauri, with a Rust engine for data and file storage) comes next.

## Run it

Needs Node 24.

```sh
npm install
npm run dev        # open http://localhost:5173
npm test           # drawing-tool and file-format tests
npm run build      # typecheck + production build
```

## What works

- Any Binance spot pair with its full name (BTC/USDT · Bitcoin). Search by code or name: `eth`, `sol/usdt`, `bitcoin`.
- Timeframes 1m, 5m, 15m, 1h, 4h, 1D, 1W. Older candles load as you scroll left; the newest candle updates live.
- Drawing tools: trendline, horizontal line, rectangle. Click to select, drag the body to move, drag an end to stretch.
- Drawings are saved per pair, survive a restart, and can be exported or imported as a JSON file (menu `⋯`).
- Volume profile (`B`): volume at each price over the candles on screen, with POC and value area. It is an estimate: each candle's volume is spread evenly over its high–low range.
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
| Engine (seam 1) | `src/engine/` | The command list the screen uses for all data and files: pairs, candles, live updates, load and save drawings. Runs in the browser today; the Rust engine will take the same commands. Contract tests run it against a fake Binance. |
| Market data | `src/data/` | `MarketSource` is the boundary every source plugs into: candles (with taker buy volume) and trades. Binance uses its free public market-data hosts. |
| Trade tape | `src/tape/` | The newest 500 trades and the newest 500 big ones, joined by trade id; drawn once per animation frame. |
| Drawing logic (seam 2) | `src/drawings/tools.ts` | A pure reducer: clicks and keys in, drawings out. Tested. |
| Drawing file format | `src/drawings/model.ts` | Time + price points with a format version, independent of the chart library. |
| Painting drawings | `src/chart/DrawingsLayer.ts` | A lightweight-charts series primitive. |
| Profiles | `src/profile/`, `src/chart/ProfileLayer.ts` | Volume profile and market profile as pure functions over candles (tested); the layer paints them, like the drawings. |
| Asset names | `src/data/asset-names.json` | Shipped with the app. Refresh before a release: `node scripts/update-asset-names.mjs`. |
| Screen | `src/components/`, `src/App.tsx`, `src/theme.ts` | React, teaktree design tokens. |

In the prototype, drawings are kept in browser storage. The desktop app will keep one JSON file per pair in the OS app-data folder, in the same format.

## Licence

GNU GPL v3, see [LICENSE](LICENSE).

## Credits

- Charts: TradingView Lightweight Charts™. Copyright (c) 2025 TradingView, Inc. https://www.tradingview.com/ (Apache License 2.0).
- Market data and asset names: Binance public data.
- Fonts: Instrument Sans, Geist Mono, IBM Plex Mono (SIL Open Font License 1.1).
- React (MIT), Vite (MIT).
