# Chart Settings

The gear in the top bar opens Settings. There the user picks the colours of rising candles, falling candles, line/area and background. They can also hide the grid, switch dark or light mode, and open the position size settings. Each choice applies at once and survives a reload.

## Sub-features

- `look-colours`: five presets, a custom colour picker and `Theme colour` for each of the four colours.
- `look-grid`: Grid lines `Show` / `Hide`.
- `look-mode`: Mode `Dark` / `Light`.
- `look-reset`: `Reset colours` puts all four back to the theme's colours.
- `look-close`: `Done` or `Esc` closes the dialog.

## How to get to it (user POV)

- The gear button, `aria-label="Settings"`, left of `⋯` in the top bar.

## Driving it with verify.mjs

Preconditions:

- Baseline state.

Steps (the journey is `journeys/chart-settings.mjs`):

- **Open.** Click `Settings`. The `.chart-settings` dialog appears.
- **Change.** Click `Rising candles: #26a69a`, then Grid lines `Hide`, then `Light`. The screenshot shows a light chart with no grid.
- **Saved.** In `teaktree.settings`, `look.up` is `#26a69a` and `look.grid` is `false`. `teaktree.theme` is `"light"`.
- **Reload.** Run `page.reload()`. The same values are there and the screenshot is still light and gridless.
- **Reset and close.** Click `Reset colours`, then press `Esc`. The dialog is gone and `look.up` is `null`.

## Gotchas

- The theme is stored in `teaktree.theme`, not inside `teaktree.settings`.
- The swatch labels include the hex value. Presets can change, so read them from the dialog if a click misses.
