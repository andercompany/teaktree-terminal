# Drawings and position tools

A user marks the chart with lines, boxes, notes and long or short position tools. A position shows its risk zone and reward zone, its size, and its outcome against the candles. Drawings belong to one pair (or one idea) and must leave the screen when the user switches away.

## Sub-features

- `pos-place`: `S` or `L` and one click place a short or long, with Stop, Target and summary tags.
- `pos-edit`: drag the entry, stop or target. `F` flips long ↔ short. `P` opens properties. `Del` deletes.
- `pos-switch`: after switching to another tab or pair, nothing of the old position remains painted.
- `draw-basic`: `T`, `H`, `R` and `N` draw a trendline, horizontal line, rectangle and note.

## How to get to it (user POV)

- The left rail buttons (`Short position, shortcut S`, and so on).
- The keys `S`, `L`, `T`, `H`, `R` and `N` with the mouse over the chart.

## Driving it with verify.mjs

Preconditions:

- Baseline state, with doctor OK.

Steps (the journey is `journeys/short-position-switch.mjs`):

- **Place a short.** Move the mouse to 60%/45% of `.chart`, press `s`, then click the same point. `.statusbar .saved` reads `1 drawing`. The screenshot shows the red Stop tag above, the green Target tag below, and `Short · R:R 2.00 …`.
- **Switch away.** Click the `Chart` tab, or press `/`, type `ETHUSDT` and press `Enter`. The count reads `0 drawings`. Read the screenshot: no zone, tag or handle is left.
- **Switch back.** Click the idea tab. The short is back, with the same tags.
- **Proof.** Screenshots `idea-with-short`, `chart-tab-after-switch` and `eth-after-switch`, plus `storage.json` (the short sits inside the idea, in `teaktree.idea.<id>`).

## Gotchas

- A press of `s` with the pointer off the chart can arm the tool without placing anything. Always hover first.
- Pair data is cached after the first load, so a switch finishes within 50 ms. A race that shows only on a cold or slow network will not show here. To widen the window, slow the network with Playwright's `page.route` or CDP `Network.emulateNetworkConditions`.
- Reported 2026-12-15, not reproduced yet: "a short position, switching from BTCUSDT to Chart, leaves part of the chart behind". The tab switch, the pair switch, a short still selected, 4h and line-chart variants all came out clean in headless Chrome. When the exact steps are known, add them to this file as a journey step.

- A position placed on 1h must stay where it was placed on 4h and 1W, not stick to the left edge: `journeys/position-other-timeframe.mjs`.
