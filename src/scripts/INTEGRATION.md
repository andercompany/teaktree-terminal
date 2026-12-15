# Wiring the script editor and indicators into the app

For the parent. Everything under `src/scripts/` and the new files in
`src/chart/` are done and tested on their own:

```
npx vitest run src/scripts src/chart     # 21 + 14 + 11 tests (plus coords' 7)
```

This file lists the changes to files this worker did not touch: `engine.ts`,
`web.ts`, `engine.test.ts`, `settings.ts`, `App.tsx`, `Chart.tsx`,
`StatusBar.tsx`. `styles.css` needs nothing; the layout hooks are in
`src/scripts/scripts.css`.

## What is here

| File | What it is |
|---|---|
| `src/scripts/model.ts` | Script file format, tolerant parser, safe ids, `parseIndicatorUses` (for settings) |
| `src/scripts/store.ts` | `createScriptStore(storage)`, `ScriptStorage` (the 4 engine commands), `importScript`, `exportScript` |
| `src/scripts/templates.ts` | 4 templates: Moving average (EMA), RSI, MACD, EMA cross signals |
| `src/scripts/codeEditor.ts` | CodeMirror 6 setup: line numbers, JS colours, error-line highlight, Ctrl+Enter / Ctrl+S |
| `src/scripts/ScriptEditor.tsx` | The right-side panel (props only) |
| `src/scripts/scripts.css` | Its styles and the `.workspace.with-scripts` layout hook |
| `src/chart/indicatorData.ts` | Pure: values → series points, colour names → theme colours, markers, redraw plan |
| `src/chart/IndicatorLayer.ts` | Draws results on a lightweight-charts chart; owns and frees its series and panes |
| `src/chart/indicatorFeed.ts` | Runs indicators when candles/settings change; throttles live ticks; drops stale answers |

## Decisions built in

- **Editor: CodeMirror 6**, measured against Monaco (below). Only the
  CodeMirror packages that are imported are installed, pinned exact.
- **Run = save + show on the chart.** Ctrl+S saves without running.
  Switching scripts and closing the panel save unsaved typing. No "unsaved
  changes?" questions anywhere.
- **Opening a script runs it once** (to learn its settings and show any
  error) but adds it to the chart only if it is already there. The Run
  button says "Run · add to chart" when it isn't.
- **Changing a setting re-runs** (after 250 ms of no changes) and puts the
  indicator on the chart.
- **Import is always a new copy** (new id, today's dates), so it never
  replaces a saved script.
- **Storage like the ideas store:** one key per script,
  `teaktree.script.<id>`, listed by scanning keys, no index key. The Rust
  engine: one file per script, `<app-data>/scripts/<id>.json`.
- **Ids are `[A-Za-z0-9_-]{1,64}`** (they become file names). Every
  command refuses anything else, so `../settings` can't escape the folder.
- `loadScript(id)` returns **null for a missing script** and **throws for an
  unreadable one**, the same as `loadIdea`.
- **The chart recomputes from its own candles.** The editor's run result
  is only used for the error line and the settings form. The chart's feed
  runs the script again on the chart's candles. That is one extra run per
  click, and it keeps one source of truth.
- **Colours:** teaktree names (`default blue green red amber violet`)
  follow the theme. `#hex` and `rgb()/rgba()` pass through unchanged.
  Anything else (a typo, `orange`) is painted in the default colour, never
  an error. Histograms are painted at 60% opacity so lines stay on top.
- **Live ticks re-run each indicator at most once a second** (`TICK_MS` in
  `indicatorFeed.ts`). A tick that arrives while a run is in flight is
  merged into one more run on the newest candles. Loading the chart, older
  history and settings changes always run at once, over all candles.
- **A failing script keeps its last good drawing.** Its error is reported
  once, and reported again only when it changes. `null` means it works
  again.

## Editor measurement (the spec required it)

Method: one minimal Vite 8 page per editor, all in
a scratch folder outside the repo,
each showing the same 3-line script in JavaScript mode.
- **Size:** gzip -9 of every file the production build emits (JS, CSS,
  workers, fonts), minus a blank baseline page (0.4 KB).
- **First open:** headless Chrome 1280×800, raw DevTools Protocol. Each run
  starts a new browser with an empty profile and the cache turned off, on
  localhost. It records `performance.now()` (ms since navigation start) when
  the editor first paints coloured code. The pages were run round-robin to
  spread out load from other work on this machine. 1 warm-up run was
  discarded, then 5 runs per page; the median is shown.

| Editor | Files | gzip added | Raw | First open, median of 5 (runs) |
|---|---|---|---|---|
| Blank page (baseline) | 1 | – | 0.7 KB | 93 ms (96 / 21 / 16 / 93 / 106) |
| **CodeMirror 6, lean setup (shipped)** | 1 | **136.5 KB** | 408 KB | **58 ms** (58 / 50 / 49 / 58 / 94) |
| CodeMirror 6, `basicSetup` | 1 | 163.0 KB | 494 KB | 125 ms (61 / 126 / 145 / 57 / 125) |
| Monaco 0.58, editor + JS colours only | 4 | 803.0 KB | 3,165 KB | 328 ms (328 / 309 / 330 / 315 / 340) |
| Monaco 0.58, full (`monaco-editor`) | 95 | 3,390.9 KB | 14,215 KB | 331 ms (331 / 314 / 351 / 387 / 327) |

The machine was busy (other builds were running), so differences under
about 80 ms are noise: see the baseline's spread. What is not noise:
Monaco is about 6× larger even when trimmed, and about 250 ms slower to
show code in all 10 Monaco runs. **Choice: CodeMirror 6.**

Load it **lazily** (below) so those 137 KB load only when the panel first
opens, not when the app starts.

## Dependencies added

`npm install --save-exact`:
`@codemirror/view@6.44.3 @codemirror/state@6.7.6 @codemirror/language@6.13.1
@codemirror/commands@6.11.2 @codemirror/lang-javascript@6.2.5
@lezer/highlight@1.2.5`. These pull in 10 more packages, all MIT: autocomplete,
lint, @lezer/javascript, @lezer/lr, @lezer/common, style-mod, w3c-keyname,
crelt, @marijn/find-cluster-break. There is one copy each of
`@codemirror/state` and `@codemirror/view` (CodeMirror breaks if there are
two). `npm audit --omit=dev`: **found 0 vulnerabilities**. Add to the About
credits: "Code editor: CodeMirror · MIT".

## 1. `src/engine/engine.ts`

```ts
import type { ScriptFile } from "../indicators/contract";
import type { ScriptList } from "../scripts/store";

// in interface Engine:

  /**
   * Every saved script, newest change first, with only what the list shows
   * (id, name, updatedAt). Files that can't be read are skipped and returned
   * in `broken` with the reason; never throws for a bad file.
   * Rust engine: read every `<app-data>/scripts/*.json` with the same rules as `parseScriptFile`.
   */
  listScripts(): Promise<ScriptList>;
  /** The whole script, or null when there is none. Throws if the file is unreadable or from a newer version. */
  loadScript(id: string): Promise<ScriptFile | null>;
  /** Writes the whole script as one file, replacing any old one. Throws for an id that isn't a safe file name. */
  saveScript(script: ScriptFile): Promise<void>;
  /** Deletes the script's file. Deleting one that doesn't exist is not an error. */
  deleteScript(id: string): Promise<void>;
```

With these, `Engine` fits `ScriptStorage`, so the editor takes the engine
itself (`storage={engine}`).

## 2. `src/engine/web.ts`

The storage is already `IdeaStorage` (getItem/setItem/removeItem + key/length).
`ListableStorage` in `scripts/store.ts` is the same shape, so the same object
works:

```ts
import { createScriptStore } from "../scripts/store";

  const scripts = createScriptStore(storage);
  // in the returned object:
    listScripts: () => scripts.list(),
    loadScript: (id) => scripts.load(id),
    saveScript: (script) => scripts.save(script),
    deleteScript: (id) => scripts.remove(id),
```

## 3. `src/engine/engine.test.ts`: contract tests (ready to paste)

Uses the existing `engine`, `disk` (with `key`/`length`) and `beforeEach`.

```ts
import type { ScriptFile } from "../indicators/contract";

const scriptFile = (id: string, name = "My EMA", updatedAt = 1_000): ScriptFile => ({
  format: "teaktree-script",
  version: 1,
  id,
  name,
  source: 'indicator({ name: "EMA", overlay: true });\nplot(ta.ema(close, 14));',
  createdAt: 500,
  updatedAt,
});

describe("engine: scripts on disk", () => {
  it("lists nothing before anything is saved", async () => {
    expect(await engine.listScripts()).toEqual({ scripts: [], broken: [] });
  });

  it("save, list (summary only, newest first), load gives back the same script", async () => {
    await engine.saveScript(scriptFile("a1", "Older", 1_000));
    await engine.saveScript(scriptFile("b2", "Newer", 2_000));
    expect(await engine.listScripts()).toEqual({
      scripts: [
        { id: "b2", name: "Newer", updatedAt: 2_000 },
        { id: "a1", name: "Older", updatedAt: 1_000 },
      ],
      broken: [],
    });
    expect(await engine.loadScript("a1")).toEqual(scriptFile("a1", "Older", 1_000));
  });

  it("saving again replaces the script; it is listed once", async () => {
    await engine.saveScript(scriptFile("a1", "First", 1_000));
    await engine.saveScript(scriptFile("a1", "Renamed", 3_000));
    expect((await engine.listScripts()).scripts).toEqual([{ id: "a1", name: "Renamed", updatedAt: 3_000 }]);
  });

  it("a missing script loads as null", async () => {
    expect(await engine.loadScript("nope")).toBeNull();
  });

  it("delete removes the file; deleting twice is not an error", async () => {
    await engine.saveScript(scriptFile("a1"));
    await engine.deleteScript("a1");
    await engine.deleteScript("a1");
    expect(await engine.loadScript("a1")).toBeNull();
    expect(disk.files.size).toBe(0);
  });

  it("writes the shared file format, one file per script", async () => {
    await engine.saveScript(scriptFile("a1"));
    const file = JSON.parse(disk.files.get("teaktree.script.a1")!);
    expect(file).toMatchObject({ format: "teaktree-script", version: 1, id: "a1", name: "My EMA" });
  });

  it("a broken or newer file is skipped and reported, left untouched; the others still list", async () => {
    await engine.saveScript(scriptFile("a1", "Good"));
    disk.files.set("teaktree.script.b2", "{ not json");
    disk.files.set("teaktree.script.c3", JSON.stringify({ ...scriptFile("c3"), version: 2 }));
    const list = await engine.listScripts();
    expect(list.scripts.map((s) => s.id)).toEqual(["a1"]);
    expect(list.broken).toEqual([
      { id: "b2", error: "Not a JSON file." },
      { id: "c3", error: "This file was made by a newer version of teaktree terminal." },
    ]);
    expect(disk.files.get("teaktree.script.b2")).toBe("{ not json");
  });

  it("an unreadable or newer file is an error on load, not null, so it is never overwritten by accident", async () => {
    disk.files.set("teaktree.script.b2", "{ not json");
    disk.files.set("teaktree.script.c3", JSON.stringify({ ...scriptFile("c3"), version: 2 }));
    await expect(engine.loadScript("b2")).rejects.toThrow("could not be read");
    await expect(engine.loadScript("c3")).rejects.toThrow("newer version");
  });

  it("refuses ids that could escape the scripts folder, on every command", async () => {
    await expect(engine.saveScript(scriptFile("../settings"))).rejects.toThrow();
    await expect(engine.loadScript("../settings")).rejects.toThrow();
    await expect(engine.deleteScript("a/b")).rejects.toThrow();
    expect(disk.files.size).toBe(0);
  });

  it("scripts, ideas, drawings and settings never show up in each other's lists", async () => {
    await engine.saveScript(scriptFile("a1"));
    await engine.saveDrawings("BTCUSDT", [line("x")]);
    await engine.saveSettings(await engine.loadSettings());
    expect((await engine.listScripts()).scripts.map((s) => s.id)).toEqual(["a1"]);
    expect((await engine.listIdeas()).ideas).toEqual([]);
  });
});
```

## 4. `src/settings.ts`: the default chart's indicators

Indicators on a trade idea live in the idea (`TradeIdea.indicators`, already
built). The plain "Chart" tab needs its own list, in settings:

```ts
import type { IndicatorUse } from "./indicators/contract";
import { parseIndicatorUses } from "./scripts/model";   // no import cycle: scripts/model imports only types

export interface Settings {
  // ...
  /** Indicators on the plain Chart tab (trade ideas keep their own). */
  chartIndicators: IndicatorUse[];
}
// DEFAULT_SETTINGS: chartIndicators: [],
// parseSettings:    chartIndicators: parseIndicatorUses(o.chartIndicators),
```

`engine.test.ts` → `describe("engine: settings")`: add `chartIndicators: []`
to `DEFAULTS` and to the save/load case, and add this one:

```ts
  it("keeps the chart's indicators; a broken entry is dropped, not the list", async () => {
    const chartIndicators = [{ scriptId: "a1", inputs: { length: 20 }, visible: false }];
    await engine.saveSettings({ ...(await engine.loadSettings()), chartIndicators });
    expect((await engine.loadSettings()).chartIndicators).toEqual(chartIndicators);
    disk.files.set("teaktree.settings", JSON.stringify({ chartIndicators: [{ scriptId: "../x" }, { scriptId: "b2" }] }));
    expect((await engine.loadSettings()).chartIndicators).toEqual([{ scriptId: "b2", inputs: {}, visible: true }]);
  });
```

## 5. `src/components/Chart.tsx`

New props:

```ts
import type { MutableRefObject } from "react";
import { IndicatorLayer } from "../chart/IndicatorLayer";
import { createIndicatorFeed, type ChartIndicator, type FeedRunner, type IndicatorError, type IndicatorFeed } from "../chart/indicatorFeed";

  /** Indicators to draw, with their code. Pass a stable array (useMemo). */
  indicators: ChartIndicator[];
  runner: FeedRunner;
  /** Chart keeps its current candle list here, for the script editor's Run. */
  candlesRef: MutableRefObject<Candle[]>;
  /** A script failed on this chart's candles, or (null) works again. */
  onIndicatorError: (scriptId: string, error: IndicatorError | null) => void;
```

Refs, next to `layerRef`:

```ts
  const indicatorLayerRef = useRef<IndicatorLayer | null>(null);
  const feedRef = useRef<IndicatorFeed | null>(null);
  const onIndicatorErrorRef = useRef(onIndicatorError);
  onIndicatorErrorRef.current = onIndicatorError;
```

**Create the chart once:** after `series.attachPrimitive(layer);`

```ts
    const indicatorLayer = new IndicatorLayer(chart, series, theme);
    const feed = createIndicatorFeed({ runner, layer: indicatorLayer, onError: (id, e) => onIndicatorErrorRef.current(id, e) });
    indicatorLayerRef.current = indicatorLayer;
    feedRef.current = feed;
```
and in its cleanup, before `chart.remove()`: `feed.dispose();` then null both refs.

**Theme colours:** add `indicatorLayerRef.current?.setTheme(theme);`

**Chart type swap: change the order (this is a real bug otherwise).** Today the
effect removes the old main series, then adds the new one. If an indicator
pane exists, removing the only series in the price pane makes
lightweight-charts delete that pane. The new main series then lands in the
indicator's pane. This happened in headless Chrome: panes went from 2 to 1,
and the candles shared a pane with RSI's 3 series. Replace the body after
`if (typeRef.current === chartType) return;` with:

```ts
    const format = old.options().priceFormat;
    typeRef.current = chartType;
    // Add the new series BEFORE removing the old one, so the price pane is never empty.
    const series = addMainSeries(chart, chartType, theme);
    series.setSeriesOrder(0); // under the indicator lines, as before
    series.applyOptions({ priceFormat: format });
    series.setData(barsRef.current.map((c) => toData(chartType, c)));
    old.detachPrimitive(layer);
    series.attachPrimitive(layer);
    indicatorLayerRef.current!.setMainSeries(series); // markers live on the main series
    chart.removeSeries(old);
    seriesRef.current = series;
```
(The add-first order was checked in headless Chrome: the main series stays
in pane 0 and the markers move with it.)

**Load candles effect:**
- top: `const feed = feedRef.current!;`
- where it does `barsRef.current = []; series().setData([]);`, add
  `feed.reset(); candlesRef.current = [];` (a new pair or timeframe: the old indicator lines come off at once)
- in `publish()` (first load and older history): add
  `candlesRef.current = bars; feed.setCandles(bars, "full");`
- in the live callback, after `series().update(...)`: add
  `feed.setCandles(bars, "tick");` (the feed copies the list; `bars` is changed in place)

**Indicators:** a new effect after the create effect:

```ts
  useEffect(() => {
    feedRef.current?.setIndicators(indicators);
  }, [indicators]);
```

## 6. `src/App.tsx`

```ts
import { lazy, Suspense } from "react";
import { createIndicatorRunner } from "./indicators/runner";
import type { IndicatorUse, ScriptFile } from "./indicators/contract";
import type { ChartIndicator, IndicatorError } from "./chart/indicatorFeed";
import type { Candle } from "./data/source";

// CodeMirror (~137 KB gzip) loads only when the panel first opens.
// Import nothing else from ./scripts/ScriptEditor or ./scripts/codeEditor
// in App, or the editor joins the first load.
const ScriptEditor = lazy(() => import("./scripts/ScriptEditor").then((m) => ({ default: m.ScriptEditor })));

// One sandbox for the whole app (module level, outside App).
const runner = createIndicatorRunner();
```

State, next to the other panels:

```ts
  const [scriptsPanel, setScriptsPanel] = useState(false);
  const candlesRef = useRef<Candle[]>([]);
  /** Saved scripts used on the chart in view: id → file, or null if it is missing/unreadable. */
  const [scriptFiles, setScriptFiles] = useState<Record<string, ScriptFile | null>>({});

  // The chart in view: an idea tab uses the idea's own list, the Chart tab the settings' list.
  const uses = activeIdea ? activeIdea.indicators : settings.chartIndicators;
  const setUses = useCallback(
    (f: (u: IndicatorUse[]) => IndicatorUse[]) => {
      if (activeIdea) void updateIdea(activeIdea.id, { indicators: f(activeIdea.indicators) });
      else setSettings((s) => ({ ...s, chartIndicators: f(s.chartIndicators) }));
    },
    [activeIdea, updateIdea],
  );

  // Load the code of every script on the chart in view, once.
  useEffect(() => {
    for (const u of uses) {
      if (u.scriptId in scriptFiles) continue;
      engine.loadScript(u.scriptId).then(
        (file) => {
          setScriptFiles((m) => ({ ...m, [u.scriptId]: file }));
          if (!file) setNotice("An indicator on this chart was deleted; it is not shown.");
        },
        (e: Error) => {
          setScriptFiles((m) => ({ ...m, [u.scriptId]: null }));
          setNotice(e.message);
        },
      );
    }
  }, [uses, scriptFiles]);

  const chartIndicators = useMemo<ChartIndicator[]>(
    () =>
      uses.flatMap((u) => {
        const f = scriptFiles[u.scriptId];
        return f ? [{ scriptId: u.scriptId, source: f.source, inputs: u.inputs, visible: u.visible }] : [];
      }),
    [uses, scriptFiles],
  );

  const onIndicatorError = useCallback(
    (id: string, e: IndicatorError | null) => {
      if (e) setNotice(`${scriptFiles[id]?.name ?? "An indicator"}: ${e.line ? `Line ${e.line}: ${e.message}` : e.message}`);
    },
    [scriptFiles],
  );
```

**Shortcut, proposed `E` (script Editor):** free. Not one of
V T H R L S C P F W D O, 1–7, Ctrl+K, /, Del, Esc. The tool reducer and the
properties window don't use it either. In `onKey`, after the
`if (positionDialog || ideasPanel) return;` line:

```ts
      if (e.key.toLowerCase() === "e" && !toolsRef.current.editing) {
        setScriptsPanel((v) => !v);
        return;
      }
```
Do **not** add `scriptsPanel` to the Escape list or to the "block shortcuts"
line. The panel is docked, not a dialog: the drawing tools keep working
while it is open, and Esc stays "cancel drawing". The panel stops plain
keys typed inside it from reaching `window`, so typing "e" or "t" in the
code or a field never toggles the panel or switches a tool. Ctrl/Cmd keys
and Escape still pass through. Close it with × or E.

**Menu:** `<button role="menuitem" onClick={() => setScriptsPanel(true)}>Script editor (E)</button>`

**Workspace:** the panel is the last child of `<main>`:

```tsx
      <main className={["workspace", activeIdea && "with-note", scriptsPanel && "with-scripts"].filter(Boolean).join(" ")}>
        {/* Toolbar, Chart, IdeaNote as today; Chart gets the 4 new props: */}
        {/* indicators={chartIndicators} runner={runner} candlesRef={candlesRef} onIndicatorError={onIndicatorError} */}
        {scriptsPanel && (
          <Suspense fallback={null}>
            <ScriptEditor
              storage={engine}
              run={(source, inputs) => runner.run(source, candlesRef.current.slice(), inputs)}
              uses={uses}
              onApply={(script, inputs) => {
                setScriptFiles((m) => ({ ...m, [script.id]: script }));
                setUses((list) =>
                  list.some((u) => u.scriptId === script.id)
                    ? list.map((u) => (u.scriptId === script.id ? { ...u, inputs } : u))
                    : [...list, { scriptId: script.id, inputs, visible: true }],
                );
              }}
              onToggleVisible={(id) => setUses((list) => list.map((u) => (u.scriptId === id ? { ...u, visible: !u.visible } : u)))}
              onRemoveFromChart={(id) => setUses((list) => list.filter((u) => u.scriptId !== id))}
              onClose={() => setScriptsPanel(false)}
            />
          </Suspense>
        )}
      </main>
```
`.workspace.with-scripts` (and `.with-note.with-scripts`) are in
`scripts.css`, which loads with the lazy panel. To avoid one frame of the
old layout on first open, you can move those two lines into `styles.css`.

The panel shows the scripts on the chart **in view**. Switching tabs while
it is open updates the Hide/Show/× buttons to that tab's chart. The open
script and its settings form stay as they are until another script is
opened.

## 7. `src/components/StatusBar.tsx`

Add `{ keys: ["E"], label: "Scripts" }` after `{ keys: ["C"], label: "Chart type" }`.

## Things to know

- **Line numbers come from the runner.** The editor highlights
  `error.line` as given (1 = the first line of the script). If the sandbox
  wraps the script in extra lines, the runner must subtract them. The fake
  runner used in the browser check did this; check it on the real runner
  in the click-through.
- **Deleting a script** removes it from the chart in view (`onRemoveFromChart`).
  Other charts and ideas that still use it show nothing for it, plus the
  notice from the loader above. Nothing else is deleted.
- **A script used on two charts** has one file. Editing it changes it on
  both, and each chart keeps its own settings (`IndicatorUse.inputs`).
- **Markers** from all visible indicators are merged onto the main series.
  Hiding an indicator hides its markers. A hidden indicator with its own
  pane gives the room back to the price chart.
- `IndicatorLayer.set()` takes the full candle list every time and works
  out whether to append, update the last point, or redraw everything.
  There is no separate "update" call to get wrong.
- Templates are tested through the real `createIndicatorRunner()`
  (`scripts.test.ts`), so a rename of a script helper fails a test, not the
  trader's first script.

## Checked in headless Chrome (not a substitute for Ander's click-through)

A scratch page (`…\scratchpad\editor-lab\applab`) mounted the real panel
next to a real chart, with the real script API standing in for the
sandbox. It was driven over the DevTools Protocol: 36 of 36 checks passed,
with no page errors. The checks:
- New from a template, list, line numbers, 6 syntax colours
- Settings form from `meta.inputs`; changing a field re-runs and keeps focus
- Run adds RSI in its own pane; Ctrl+Enter runs once
- Error shows "Line 3: boom is not defined" and the line is painted red;
  undo + run clears it
- Light mode recolours plots and code
- Hide gives the pane's room back, and hiding hides markers
- A live tick, a new candle and older history keep the same number of
  series and panes (no leak)
- The add-first chart-type swap works; the remove-first order shows the bug
- Delete asks first, then removes the plots and markers
- Removing the last indicator leaves 1 pane and 1 series

**Untested:** the real QuickJS worker runner in the browser, and the real
App/Chart wiring above (it doesn't exist yet).

## Click-through for Ander (after wiring)

1. Press E → panel opens on the right. New → RSI → Run → RSI pane under the chart.
2. Change Length to 21 → the line changes within a second.
3. Type `boom();` on a new line, Ctrl+Enter → red line and "Line N: boom is not defined"; the old RSI stays drawn.
4. Switch C (chart type) with RSI on → candles stay on top, RSI stays below.
5. Scroll far left (older history) → RSI goes all the way back.
6. Hide → pane gone; Show → back. × → off the chart, still in the list.
7. Export, delete, import the file → it comes back as a copy.
8. Write one indicator of your own from the EMA template in under 10 minutes (the spec's human check).
