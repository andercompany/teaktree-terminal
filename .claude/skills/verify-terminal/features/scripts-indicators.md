# Script editor and indicator lines

`E` opens the script editor, where users write indicators. Changing a setting rewrites that value in the code and lights it up. Changing a value in the code and pressing Run moves the setting. On the chart, each indicator's label (top-left) has a gear. The gear opens a line window: `1`–`6` set the colour, `W` the width, `D` solid or dashed, and `↑`/`↓` pick the line.

## Sub-features

- `script-new`: `New` → template (`Moving average (EMA)`, `RSI`, …) → Run puts the indicator on the chart.
- `sync-setting-to-code`: a setting change rewrites the literal default in the code, with an amber `.cm-synced` flash.
- `sync-code-to-setting`: editing the default, then `Ctrl+Enter`, updates the setting and the chart.
- `lines-style`: the legend gear → colour, width and dash are saved per line.
- `legend-actions`: hide or show, remove, move to another pane, and `{ }` to open the code.

## How to get to it (user POV)

- The `E` key, or `SCRIPT EDITOR` at the bottom.
- Hover an indicator's label on the chart. Its buttons are `Settings` (the gear), `Move to` and others.

## Driving it with verify.mjs

Preconditions:

- Baseline state.

Steps (the journey is `journeys/scripts-and-indicator-lines.mjs`):

- **Add EMA.** Press `e`, click `New`, click `Moving average (EMA)`, then click `.scripts-run`. A legend row appears.
- **Setting → code.** Fill the first `.scripts-inputs input[type=number]` with `50`. `.cm-content` contains `input.number("length", 50,` and `.cm-synced` is present.
- **Code → setting.** Select all in `.cm-content`, insert the code with `30`, then press `Control+Enter`. The field reads `30` and `chartIndicators[0].inputs.length` is `30`.
- **Line window.** Hover `.legend-row`, then click `button[title="Settings"]`. `.ind-style` opens. Press `4`, `w`, `d`. The timeframe chip is unchanged, and `styles.plot0` is `{color:"red",width:3,dashed:true}`. `Esc` closes the window.

## Gotchas

- A default made of an expression (`base * 2`) is left alone in the code on purpose. The setting still changes the chart.
- Close the editor (`Esc`, click the chart, `e`) before using the legend, or the panel covers it.
- RSI has 3 lines. Use `ArrowDown` to style the second one. Check that only `plot1` changes.
