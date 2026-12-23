# teaktree terminal

A free, open-source charting terminal for crypto markets. It shows live candles from Binance, with drawing tools, volume and market profiles, order flow, and scripts. Your work stays on your own computer. There's no account, no tracking and no paywall.

![teaktree terminal: BTC/USDT 1-minute chart with an exact volume profile](docs/screenshot.png)

## Download

**Windows 10 and 11, 64-bit:** [teaktree-terminal-setup-x64.exe](https://github.com/andercompany/teaktree-terminal/releases/latest/download/teaktree-terminal-setup-x64.exe) (about 2 MB)

The installer isn't code-signed yet, so Windows may show "Windows protected your PC". Click **More info**, then **Run anyway**. Every installer is built from this source by [GitHub Actions](.github/workflows/release.yml). Each release lists the build that made it and a SHA-256 checksum, so you can check the file is the one we built.

Not on Windows? Run it in your browser from source (see [Build from source](#build-from-source)). macOS and Linux builds are planned.

## What it does

- **Any Binance spot pair**, found by code or name: `eth`, `sol/usdt`, `bitcoin`.
- **Timeframes** 1m, 5m, 15m, 1h, 4h, 1D and 1W. The newest candle updates live, and older candles load as you scroll left.
- **Drawings:** trendline, horizontal line, rectangle, long and short positions, and notes. They are saved per pair and come back after a restart. You can export and import them as JSON.
- **Volume profile (`B`):** volume at each price, with the point of control and the value area.
  - It is built from every real trade when up to 300,000 trades are on screen, which covers 1m and most 5m charts.
  - Above that, it is an estimate that spreads each candle's volume over its range.
  - The chart's top-right corner says which one you're seeing.
- **Market profile (`M`):** one letter per half hour for each UTC day, with the value area and initial balance.
- **Order flow:** cumulative volume delta (CVD), and a live trade tape (`Shift+T`) that highlights big trades.
- **Trade ideas:** save a chart with its drawings and notes as an idea, and open it in its own tab.
- **Scripts (`E`):** write your own indicators in JavaScript. They run in a sandbox with no network access.
- **Dark and light mode.**

The label in the top bar always says where prices come from and how fresh they are.

## Keyboard

Every shortcut is also shown in the bar at the bottom of the screen.

| Key | Does |
|---|---|
| `/` or `Ctrl+K` | Search pairs |
| `1` – `7` | Timeframe 1m … 1W |
| `V` | Select and move |
| `T` / `H` / `R` | Trendline / horizontal line / rectangle |
| `L` / `S` | Long / short position |
| `N` | Note |
| `C` | Chart type |
| `B` | Volume profile on or off |
| `M` | Market profile on or off (1m – 1h charts) |
| `E` | Script editor |
| `Shift+T` | Trade tape |
| `P` | Properties of the selected drawing |
| `Del` | Delete the selected drawing |
| `Esc` | Cancel, or deselect |

## Your data

- **Market data** comes from Binance's free public market-data servers (`data-api.binance.vision`). The desktop app can't connect to anything else.
- **Your work** (drawings, ideas, scripts and settings) never leaves your computer.
  - In the desktop app it is kept as plain JSON files in `%APPDATA%\com.andercompany.teaktree-terminal\`, one per pair, idea and script.
  - In the browser it is kept in the browser's local storage.

## Build from source

You need Node 24. For the desktop app you also need [Rust](https://rustup.rs) and, on Windows, the Visual Studio "Desktop development with C++" workload.

```sh
npm install
npm run dev            # in a browser at http://localhost:5173
npm run desktop        # the desktop app, in its own window
npm test               # screen and engine tests
npm run test:rust      # desktop file-storage tests
npm run desktop:build  # the app and its installer, in src-tauri/target/release/
```

## How it's built

| Part | Where | What it does |
|---|---|---|
| Engine | `src/engine/` | Every command the screen uses for data and files: pairs, candles, live updates, trades, and saving drawings, ideas, scripts and settings. `web.ts` saves to browser storage and `desktop.ts` saves to disk. Contract tests run it against a fake Binance. |
| Desktop app | `src-tauri/` | Tauri 2. The Rust side only reads and writes the JSON files. It writes to a temporary file first, so a crash can't leave a half-written one. The screen's parsers decide what a file means. |
| Market data | `src/data/` | `MarketSource` is the boundary every data source plugs into. |
| Volume and market profiles | `src/profile/`, `src/chart/ProfileLayer.ts` | Pure functions over candles and trades, with tests. `history.ts` fetches real trades in pages of 1,000. |
| Drawings | `src/drawings/`, `src/chart/DrawingsLayer.ts` | A pure reducer turns clicks and keys into drawings. The file format stores time and price, separate from the chart library. |
| Scripts | `src/scripts/`, `src/indicators/` | A sandboxed worker runs your scripts. The indicators match TA-Lib to 1e-13. |
| Screen | `src/components/`, `src/App.tsx` | React and Lightweight Charts. |

[CHANGELOG.md](CHANGELOG.md) records what changed and how it was checked. [TODO.md](TODO.md) lists what's next.

## Contributing

Issues and pull requests are welcome. Before you open a pull request, run `npm test`, `npm run typecheck` and `npm run test:rust`. CI runs the same checks on every pull request.

## Licence

GNU GPL v3. See [LICENSE](LICENSE).

## Credits

- Charts: TradingView Lightweight Charts™. Copyright (c) 2025 TradingView, Inc. https://www.tradingview.com/ (Apache License 2.0).
- Market data and asset names: Binance public data.
- Fonts: Instrument Sans, Geist Mono and IBM Plex Mono (SIL Open Font License 1.1).
- React (MIT), Vite (MIT), Tauri (MIT or Apache License 2.0).

Made by [Ander Company](https://andercompany.com).
