# teaktree terminal verification map

This folder is the maintained source for verifying what a user of the teaktree terminal can do. Read this index before driving the app, then use the matching feature file as the recipe.

## Baseline preconditions

- An instance launched by `verify.mjs launch` on `http://localhost:5180/`, with `verify.mjs doctor` reporting OK.
- Internet access to Binance's public market-data hosts. The chart has no offline mode.
- A fresh browser context, which `drive` provides. It starts on BTC/USDT 1h, dark mode, the Chart tab, with no drawings, ideas or indicators.

## Driving conventions

- Start each journey with `ready()`.
- Before a drawing-tool key, move the mouse over the chart: tool keys act on the chart under the pointer.
- Prefer `aria-label`s and tab roles. Fall back to the class names listed in SKILL.md.
- Shortcut keys are literal: `S` short, `L` long, `T` trendline, `H` horizontal, `R` rectangle, `N` note, `E` scripts, `C` chart type, `B` volume profile, `M` market profile, `Shift+T` trade tape, `1`–`7` timeframe, `/` search, `Esc` cancel.

## Proof and skip reporting

- Pair each action with a screenshot and a check of the saved state.
- For anything painted on the canvas (drawings, positions, indicator lines), Read the screenshot. Counts alone don't prove the canvas is clean.
- Report an unreachable path with the command tried and the missing precondition, such as no network.

## Features

- [Drawings and position tools](./drawings-positions.md): long and short positions, and switching tabs and pairs with them on screen.
- [Trade-idea tabs](./idea-tabs.md): saving the chart as an idea, the Chart tab, and switching between them.
- [Chart Settings](./chart-settings.md): candle colours, grid and mode, from the top-bar gear.
- [Script editor and indicator lines](./scripts-indicators.md): the setting ↔ code sync, and the legend gear's line colours window.
- [Volume profile and market profile](./profiles.md): `B` and `M`, the menu items, the 4h note, and keys that must not fire; reading the canvas by pixel counts.
- [Order flow](./order-flow.md): CVD from the menu, its values on scroll-back, and the trade tape (`Shift+T`).
