# Order flow: CVD and the trade tape

CVD (cumulative volume delta) adds up what takers bought minus what they sold, candle by candle. It comes from Binance's taker buy volume on each candle, so it has full history. The trade tape lists every trade on the chart's pair as it happens, newest on top, with buys and sells in the chart's rising and falling colours and big trades highlighted.

## Sub-features

- `cvd-add`: menu `⋯` → `Add CVD (volume delta)` puts CVD in its own pane. A second click keeps one CVD, and shows it again if it was hidden.
- `cvd-reset`: the `Reset each` setting is `auto` (UTC day on 1h and shorter, never on 4h and longer), `day`, `week` (Monday 00:00 UTC) or `none`. `Delta columns` adds each candle's delta as columns.
- `cvd-stable`: values already on screen don't change when older candles load on scroll-back (day and week reset).
- `tape-open`: `Shift+T` or menu `Trade tape (Shift+T)` opens the tape right of the chart. `Shift+T` again closes it.
- `tape-big`: `Big ≥` sets the big-trade value in the pair's quote currency, saved per currency (default 10000). `Big only` shows only big trades.
- `tape-follow`: the tape follows the chart's pair, also from an idea tab.

## How to get to it (user POV)

- The `⋯` menu in the top bar: `Add CVD (volume delta)` and `Trade tape (Shift+T)`.
- `Shift+T` anywhere outside a text field. Plain `T` is still the trendline.
- The bottom bar lists `Shift+T Tape`.

## Driving it with verify.mjs

Preconditions:

- Baseline state.

Steps (the journey is `journeys/order-flow.mjs`):

- **Add CVD.** Click `Menu`, then `Add CVD`. A `.legend-row` with `CVD` appears. `chartIndicators` has `scriptId: "cvd"`, and `teaktree.script.cvd` exists.
- **Values stay put.** Double-click the time axis (this puts the newest candle at a fixed place), hover three x positions, and read `.legend-values span[title="CVD"]`. Drag the chart right until a `/klines?…endTime=` request goes out. Double-click the time axis again and read the same three positions. The values must match.
- **Tape.** Hover the chart, then press `Shift+T`. `.tape-row` fills (500 rows on BTCUSDT) and `.tape-pair` reads `BTC/USDT`. The trendline button is not pressed. `.tape-row.buy` is `rgb(46, 199, 106)` and `.tape-row.sell` is `rgb(248, 113, 113)` in dark mode.
- **Big only.** Fill `input[aria-label="Big trade value in USDT"]` with `1000`. `.tape-row.big` rows appear. Click `Big only`. Every row is `.big` and its value is at least 1000. In `teaktree.settings`, `tape` is `{ big: { USDT: 1000 }, bigOnly: true }`.
- **Pair.** Search `ETHUSDT` and press `Enter`. `.tape-pair` reads `ETH/USDT` and every price is an ETH price.
- **Reload.** After `page.reload()`, the tape panel is back (`layout` holds `"component":"tape"`), `Big only` is still on, and CVD is still on the chart.
- **Light mode.** Menu → `Light mode`. `.tape-row.buy` is `rgb(23, 115, 74)`.

Render cost (the journey is `journeys/tape-render-cost.mjs`, about 70 s): two 30 s windows on BTCUSDT, tape closed then open. It reports main-thread ms per second from CDP `Performance.getMetrics`, long tasks, frame intervals, and trades drawn per second. The dev server runs React in development mode, so for real numbers run the same journey against `vite preview` of a production build.

## Gotchas

- Read rows with `allTextContents()`, not `innerText`.
- Pixel drags don't come back to the same candles: scroll-back pages move the view. Use the time-axis double-click before each read instead.
- CVD's first partly loaded day (or week) is blank on purpose. On 1m late in the UTC day, no day start is loaded at all, and then CVD sums from the first candle. Those values do change when older candles load.
- The tape's numbers depend on how busy the market is. Trades come in bursts, so redraws per second are far below trades per second.
