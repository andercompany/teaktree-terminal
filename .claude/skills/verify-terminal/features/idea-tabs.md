# Trade-idea tabs

A user saves what is on the chart as a trade idea. The idea is a tab with its own copy of the drawings, indicators, pair and timeframe. The `Chart` tab always shows the pair's own drawings file. Picking another pair while on an idea goes back to the `Chart` tab.

## Sub-features

- `idea-new`: `+` saves the chart as a new idea tab, titled with its pair (`BTCUSDT`).
- `idea-own-drawings`: drawings made in an idea stay in the idea and don't show on `Chart`.
- `idea-pair-switch`: picking a pair while on an idea moves to the `Chart` tab with that pair.
- `idea-rename-close`: double-click renames. `×` or a middle click closes the tab, and the idea stays saved.

## How to get to it (user POV)

- The `+` button, `aria-label="Save this chart as a new idea"`.
- The tab strip, `role="tablist"` named `Chart and trade ideas`.
- `IDEAS` on the right of the strip lists every saved idea.

## Driving it with verify.mjs

Preconditions:

- Baseline state.

Steps (the same journey covers it: `journeys/short-position-switch.mjs`):

- **New idea.** Click `+`. The second tab's text contains `BTCUSDT` and the tab is selected.
- **Own drawings.** Draw a short in the idea, then click `Chart`. The count reads `0 drawings` and the canvas is clean.
- **Back to the idea.** Click the idea tab. The count reads `1 drawing` and the status reads `saved in "BTCUSDT"`.
- **Pair switch from an idea.** On the idea, press `/`, type `ETHUSDT` and press `Enter`. The `Chart` tab is selected, the search label says `ETH/USDT`, and the count reads `0 drawings`.

## Gotchas

- The tab text includes the timeframe on a second line (`BTCUSDT\n1h`), so use `includes`, not equality.
- On an idea, `1`–`7` change the idea's own timeframe, not the Chart tab's.
- When a drawing is selected, number keys go to the properties instead of the timeframe.
