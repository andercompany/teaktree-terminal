# TODO

teaktree terminal only. Finished work moves to `CHANGELOG.md`.
Decisions and background: `docs/plans/teaktree-terminal.md` in the private company folder (not part of this repo).

## Now: week 1 (2026-12-13 to 2026-12-19)
- [ ] Ander reviews the redesigned prototype
- [x] Ander: install Rust (rustup) and the Visual Studio "Desktop development with C++" workload (Rust 1.100.1, 2026-12-14)
- [x] Smart App Control turned off by Ander (2026-12-14); a Rust test program now builds and runs
- [x] Engine command list (seam 1) with contract tests, browser version
- [x] Rust engine does "storage only" this week; Binance stays in the screen (2026-12-14)
- [ ] Rust engine: port the seam 1 contract tests to Rust (fake Binance), then implement until they pass
- [ ] Desktop app: wrap the screen in Tauri, so it runs as a Windows app
- [ ] Rust engine: save drawings as one JSON file per pair in the OS app-data folder (same format as today)
- [ ] Rust engine: Binance data behind the same `MarketSource` boundary
- [x] First commit (2026-12-15); work continues in a worktree on branch `and-137-terminal`
- [ ] Create the private GitHub repo `andercompany/teaktree-terminal` and push

## Phase 2 (all 4 phases built 2026-12-14) (spec: `docs/plans/teaktree-terminal-phase2.md`)
- [x] Phase 1: chart type setting (candles / line / area), saved through engine settings commands (2026-12-14)
- [x] Phase 2: long / short position tool (entry, stop, target; risk:reward and size from account size + risk %) (2026-12-14)
- [ ] Ander clicks through phases 1 and 2 with a real mouse (`npm run dev`), dark and light mode
- [x] Phase 3: trade ideas as saved files, opened in tabs (2026-12-14)
- [ ] Phase 3 follow-up: tear-out windows, after the Tauri wrapper (measure memory per WebView2 window and one shared live stream)
- [x] Phase 5: panels you can arrange, Text note tool replaces idea notes, indicator legend with show/hide and drag-to-pane (2026-12-15)
- [ ] Ander clicks through phase 5 and the 2026-12-15 feedback fixes: `N` notes, legend buttons and drag, line colours (gear), Settings (top-bar gear), setting ↔ code in the script editor
- [x] Phase 4: script editor for custom indicators; QuickJS-wasm sandbox and CodeMirror 6, both chosen by measurement (2026-12-14)
- [ ] Ander clicks through phases 3 and 4 (`npm run dev`): checklists in `src/ideas/INTEGRATION.md` §6 and `src/scripts/INTEGRATION.md` (end), dark and light mode; writes one indicator of his own

## Order flow (started 2026-12-16)
- [x] Step 1: volume profile (`B`) and market profile (`M`) from the candles the chart already loads (2026-12-16)
- [ ] Ander clicks through `B` and `M` (`npm run dev`): 1m–1h, the 4h note, dark and light mode
- [ ] Volume profile from real trades (Binance aggTrades), so it is exact instead of an estimate
- [x] CVD from the candles' taker buy volume, one click from the menu (2026-12-16)
- [x] Trade tape (`Shift+T`) with big-trade highlight and Big only (2026-12-16)
- [ ] Ander clicks through CVD and the tape (`npm run dev`): menu → Add CVD, scroll back, `Shift+T`, Big ≥, Big only, another pair, light mode
- [ ] Rust engine: `buyVolume` on every candle, `recentTrades`, `subscribeTrades`; port the new contract tests
- [ ] Bottom bar: decide how it shows more keys (it wraps today, two lines at 1440 and 1280 px)
- [ ] Tape follows an idea tab's pair: built, not yet clicked through in the browser

## Later
- [ ] Windows installer, then macOS and Linux builds (GitHub Actions)
- [ ] Code signing (~USD 220/yr) before the public download
- [ ] Opt-in update check (Tauri updater from GitHub Releases)
- [ ] Download page at andercompany.com/teaktree/product
- [ ] S&P 500 data source (free real-time stock data barely exists; decide what "delayed" is acceptable)
- [ ] Company heatmap (d3 treemap)
- [ ] More data sources (Coinbase), user API keys in the OS keychain
