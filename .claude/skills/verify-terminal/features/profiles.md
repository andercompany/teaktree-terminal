# Volume profile and market profile

`B` switches the volume profile: bars at the right edge of the price pane, one per price row over the candles on screen, value area stronger, an amber POC line across the pane, and `VAH`, `POC`, `VAL` names. `M` switches the market profile: per UTC day, one letter per half hour in every row it traded in (blocks when the days are too narrow), amber POC row, bright value area, the initial balance as a bar at the left of the day. Both are also in the `⋯` menu, and both are saved and survive a reload.

## Sub-features

- `volume-toggle`: `B` or the menu item `Volume profile (B)`.
- `market-toggle`: `M` or the menu item `Market profile (M)`; drawn on 1m, 5m, 15m and 1h only.
- `market-note`: on 4h, 1D and 1W with `M` on, the bottom bar shows `Market profile needs 1h or lower` (`.statusbar .profile-note`).
- `saved`: `teaktree.settings` keys `volumeProfile` and `marketProfile` (booleans).
- `key-guards`: `B` and `M` do nothing while typing (search box, script editor, a note), in the drawing properties window (`P`) or in an indicator's line colours window (legend gear).

## How to get to it (user POV)

- Hover the chart and press `B` or `M`.
- Or the `⋯` menu: the two `role="menuitemcheckbox"` items; `aria-checked` says which are on.

## Driving it with verify.mjs

Preconditions:

- Baseline state, with internet (the market profile fetches 15m candles from Binance).

Steps (the journey is `journeys/profiles.mjs`):

- **Market, then volume, on 1h.** Press `M`, then `B`. `marketProfile` and `volumeProfile` are `true`, and the canvas counts below go up.
- **Reload.** Both stay on and drawn.
- **4h.** Press `5`. The note is in the bottom bar and inside it (not cut off). The volume profile stays.
- **15m and 1m.** Press `3`, then `1`. The note is gone and letters show. On 1m, today's letters start at the left edge.
- **Other pair.** `/`, `ETHUSDT`, `Enter`, then `4` (1h). Both draw.
- **Light mode.** `⋯`, `Light mode`. Both draw.
- **Guards.** Type `bm` in the search box; press `B` in the properties window, then `M` in it again (one key per opening, see Gotchas); press `B` and `M` in the line colours window of an EMA. The saved switches do not change.
- **Menu.** The `Volume profile` item has `aria-checked="true"`; click it and the volume profile is off.

## Reading the canvas

Paint is not in the DOM. The journey reads the price pane's canvases and counts blue-dominant pixels (`b > g + 20` and `b > r + 40`). With the default line colour nothing else on the pane is blue: candles are green or red, and grid and text are grey.

- Right quarter: the volume bars. Off, 0; on, 18,000–34,000 at 1440×900.
- Left 70%: each day's initial-balance bar. Off, 0; on, 100–200.

Once an indicator line is on the chart (default blue), the counts include it.

## Gotchas

- The drawing properties window closes on any key it does not use, without acting on it (like `E` and `C`). So `B` closes it and the next `M` acts as usual. Test one key per opening.
- The bottom bar wraps: at 1440 px the keys fill row 1 and the note and drawing count sit on row 2; at 1280 px it takes three rows.
- On 1h the market profile updates once a minute (15m candles fetched again); on 1m–15m the live half hour updates with each tick.

## Exact volume profile (2026-12-20)

- `volume-status`: the text top right of the price pane, also on `.chart[data-volume-profile]`. It reads "Exact · N trades", "Estimate · finding trades", "Estimate · loading trades N%", "Estimate · 9.2M trades, exact up to 300k" or "Estimate · trades unavailable". The attribute is gone while `B` is off.
- **1m becomes exact.** Press `1`, then `B`. Within a few seconds the status starts with `Exact`, and while the chart is live the count goes up.
- **1h stays the estimate.** Press `4`. The status says how many trades are on screen and that exact works up to 300k.
- **Kept pages.** Going back to `1` is exact again in under a second, with no new page requests.
- Journey: `journeys/volume-exact.mjs`.
