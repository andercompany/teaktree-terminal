# Wiring trade ideas into the app

For the parent: everything under `src/ideas/` is done and tested on its own
(`npx vitest run src/ideas`). These are the changes to files the ideas worker
did not touch: `engine.ts`, `web.ts`, `engine.test.ts`, `settings.ts`,
`App.tsx`. Nothing is needed in `styles.css`: the layout hooks are in
`src/ideas/ideas.css`.

Already changed outside `src/ideas/`: `src/drawings/model.ts`, `parseDrawing`
is now exported (one word: `export`), so an idea's drawings use the same parser
as the per-pair file.

## Decisions built in

- Each idea **owns its copy** of the drawings. The plain per-pair chart is the
  fixed first tab, "Chart", and keeps its own file, unchanged.
- One storage key per idea, `teaktree.idea.<id>`, no index key. The list is
  made by scanning keys, so it can never disagree with the files.
- Idea ids are letters, digits, `-` and `_`, 1 to 64 characters. The Rust
  engine uses the id as a file name, so `../settings` is refused everywhere.
- `listIdeas()` returns `{ ideas, broken }`. Broken files are listed with
  their error, never deleted and never overwritten by listing.
- `loadIdea(id)` gives `null` for a missing idea (a restored tab whose idea was
  deleted just closes) and **throws** for an unreadable one, as `loadDrawings`
  does, so a broken file is never replaced with an empty idea.
- Times are milliseconds (`Date.now()`), like `ScriptFile`.
- Importing never overwrites: an idea whose id is already taken gets a new id
  (`ideaForImport`).
- Closing a tab only closes it. Closing the active tab moves to its left
  neighbour; "Chart" is the left neighbour of the first idea tab.

## 1. `src/engine/engine.ts`

Add the imports and four commands:

```ts
import type { TradeIdea } from "../ideas/model";
import type { IdeaList } from "../ideas/store";

export interface Engine extends MarketSource {
  // ...existing commands...

  /**
   * Every saved trade idea, newest change first, with only what the list shows
   * (id, title, symbol, timeframe, updatedAt). Files that can't be read are
   * skipped and returned in `broken` with the reason; one bad file never stops
   * the rest. Never throws for a bad file.
   * Rust engine: read every `<app-data>/ideas/*.json`, parse each with the same
   * rules as `parseIdeaFile`.
   */
  listIdeas(): Promise<IdeaList>;
  /** The whole idea, or null when there is none. Throws if the file is unreadable or from a newer version. */
  loadIdea(id: string): Promise<TradeIdea | null>;
  /** Writes the whole idea as one file, replacing any old one. Throws for an id that isn't a safe file name. */
  saveIdea(idea: TradeIdea): Promise<void>;
  /** Deletes the idea's file. Deleting one that doesn't exist is not an error. */
  deleteIdea(id: string): Promise<void>;
}
```

## 2. `src/engine/web.ts`

The idea store has to list keys, so the storage type widens from `KeyValue`
to `IdeaStorage` (adds `length` and `key(i)`; `localStorage` already has both,
so `engine/index.ts` doesn't change).

```ts
import { createIdeaStore, type IdeaStorage } from "../ideas/store";
// KeyValue import can go if nothing else uses it.

export function createWebEngine(source: MarketSource, storage: IdeaStorage): Engine {
  const store = createStorageDrawingStore(storage);
  const ideas = createIdeaStore(storage);
  return {
    // ...existing...
    listIdeas: () => ideas.list(),
    loadIdea: (id) => ideas.load(id),
    saveIdea: (idea) => ideas.save(idea),
    deleteIdea: (id) => ideas.remove(id),
  };
}
```

## 3. `src/settings.ts`: open tabs survive a restart

The spec puts the tab list in settings (the Rust engine owns that file).

```ts
import { parseIdeaTabs, type IdeaTabsState } from "./ideas/model";

export interface Settings {
  // ...existing...
  /** Open trade-idea tabs, left to right, and the active one (null = the Chart tab). */
  ideaTabs: IdeaTabsState;
}

// Keep this a literal, NOT `ideaTabs: NO_TABS`: ideas/model imports settings,
// so using an import from it at the top level here breaks when ideas/model
// loads first. Inside functions (parseSettings) it is safe.
export const DEFAULT_SETTINGS: Settings = {
  chartType: "candles",
  accountSize: 10_000,
  riskPct: 1,
  ideaTabs: { open: [], active: null },
};

// in parseSettings, after `o` is read:
  const tabs = typeof o.ideaTabs === "object" && o.ideaTabs !== null ? (o.ideaTabs as Record<string, unknown>) : {};
  return {
    // ...existing three fields...
    ideaTabs: parseIdeaTabs(tabs.open, tabs.active),
  };
```

**Untested:** the import cycle `settings.ts ↔ ideas/model.ts`. It is safe as
long as neither file uses the other's exports at the top level (checked by
reading, not by running). If it bites, move `CHART_TYPES`/`ChartType` into
their own file.

## 4. `src/engine/engine.test.ts`

### 4a. `memoryDisk` must list keys

```ts
import type { IdeaStorage } from "../ideas/store";

function memoryDisk(): IdeaStorage & { files: Map<string, string> } {
  const files = new Map<string, string>();
  return {
    files,
    get length() {
      return files.size;
    },
    key: (i) => [...files.keys()][i] ?? null,
    getItem: (k) => files.get(k) ?? null,
    setItem: (k, v) => void files.set(k, v),
    removeItem: (k) => void files.delete(k),
  };
}
```

(`KeyValue` import can then go.)

### 4b. New block: paste at the end

Needs `import { newIdea, toIdeaFile, type TradeIdea } from "../ideas/model";`.
Uses the file's existing `line`, `disk` and `engine`. Verified: all 9 pass
against `createIdeaStore` + `createStorageDrawingStore` on this `memoryDisk`.

```ts
describe("engine: trade ideas", () => {
  const idea = (id: string, updatedAt: number, title = id): TradeIdea => ({
    ...newIdea("BTCUSDT", "4h", "line", [line("a")], updatedAt, id),
    title,
  });

  it("save, list, load and delete", async () => {
    const a = { ...idea("a", 1000, "BTC breakout"), note: "Wrong below 95." };
    await engine.saveIdea(a);
    expect(await engine.loadIdea("a")).toEqual(a);
    expect((await engine.listIdeas()).ideas.map((i) => i.id)).toEqual(["a"]);
    await engine.deleteIdea("a");
    expect(await engine.listIdeas()).toEqual({ ideas: [], broken: [] });
    expect(await engine.loadIdea("a")).toBeNull();
  });

  it("lists newest change first, with only what the list shows", async () => {
    await engine.saveIdea(idea("old", 1000, "Old"));
    await engine.saveIdea(idea("new", 2000, "New"));
    const { ideas } = await engine.listIdeas();
    expect(ideas).toEqual([
      { id: "new", title: "New", symbol: "BTCUSDT", timeframe: "4h", updatedAt: 2000 },
      { id: "old", title: "Old", symbol: "BTCUSDT", timeframe: "4h", updatedAt: 1000 },
    ]);
  });

  it("saving again replaces the idea", async () => {
    await engine.saveIdea(idea("a", 1000, "First"));
    await engine.saveIdea(idea("a", 2000, "Renamed"));
    expect((await engine.listIdeas()).ideas).toMatchObject([{ id: "a", title: "Renamed", updatedAt: 2000 }]);
  });

  it("writes one file per idea in the shared format, so ideas move between the browser and the desktop app", async () => {
    await engine.saveIdea(idea("a", 1000));
    await engine.saveIdea(idea("b", 1000));
    expect(disk.files.size).toBe(2);
    const file = JSON.parse(disk.files.get("teaktree.idea.a")!);
    expect(file).toMatchObject({ format: "teaktree-idea", version: 1, id: "a", symbol: "BTCUSDT", timeframe: "4h", chartType: "line" });
  });

  it("a broken idea file is skipped and reported, never fatal, and left untouched", async () => {
    await engine.saveIdea(idea("good", 1000));
    disk.files.set("teaktree.idea.bad", "{ not json");
    const list = await engine.listIdeas();
    expect(list.ideas.map((i) => i.id)).toEqual(["good"]);
    expect(list.broken).toEqual([{ id: "bad", error: "Not a JSON file." }]);
    expect(disk.files.get("teaktree.idea.bad")).toBe("{ not json");
  });

  it("a file from a newer version is refused with a clear message", async () => {
    disk.files.set("teaktree.idea.future", JSON.stringify({ ...toIdeaFile(idea("future", 1000)), version: 2 }));
    expect((await engine.listIdeas()).broken).toEqual([
      { id: "future", error: "This file was made by a newer version of teaktree terminal." },
    ]);
    await expect(engine.loadIdea("future")).rejects.toThrow("newer version");
  });

  it("an unreadable idea is an error, not an empty idea, so it is never overwritten by accident", async () => {
    disk.files.set("teaktree.idea.bad", "{ not json");
    await expect(engine.loadIdea("bad")).rejects.toThrow("could not be read");
  });

  it("an idea owns its drawings: saving the pair's drawings does not change it", async () => {
    await engine.saveIdea(idea("a", 1000));
    await engine.saveDrawings("BTCUSDT", [line("x"), line("y")]);
    expect((await engine.loadIdea("a"))!.drawings.map((d) => d.id)).toEqual(["a"]);
  });

  it("refuses an id that is not a safe file name", async () => {
    await expect(engine.saveIdea({ ...idea("a", 1000), id: "../settings" })).rejects.toThrow("not a valid idea id");
    await expect(engine.loadIdea("../settings")).rejects.toThrow("not a valid idea id");
    await expect(engine.deleteIdea("a/b")).rejects.toThrow("not a valid idea id");
  });
});
```

### 4c. Settings tests: replace the three existing ones

The new `ideaTabs` field changes the exact `toEqual` values.

```ts
describe("engine: settings", () => {
  const DEFAULTS = { chartType: "candles", accountSize: 10_000, riskPct: 1, ideaTabs: { open: [], active: null } };

  it("gives the defaults before anything is saved", async () => {
    expect(await engine.loadSettings()).toEqual(DEFAULTS);
  });

  it("save then load gives back the same settings, open tabs included", async () => {
    const s = { chartType: "area" as const, accountSize: 2500, riskPct: 0.5, ideaTabs: { open: ["a", "b"], active: "b" } };
    await engine.saveSettings(s);
    expect(await engine.loadSettings()).toEqual(s);
  });

  it("a broken or partly wrong file falls back to defaults field by field", async () => {
    disk.files.set("teaktree.settings", "{ not json");
    expect(await engine.loadSettings()).toEqual(DEFAULTS);
    disk.files.set("teaktree.settings", JSON.stringify({ chartType: "renko", accountSize: -5, riskPct: 2 }));
    expect(await engine.loadSettings()).toEqual({ ...DEFAULTS, riskPct: 2 });
  });

  it("saved tabs: bad ids and repeats dropped, a stale active tab falls back to Chart", async () => {
    disk.files.set("teaktree.settings", JSON.stringify({ ideaTabs: { open: ["a", "a", "../x", 7, "b"], active: "gone" } }));
    expect((await engine.loadSettings()).ideaTabs).toEqual({ open: ["a", "b"], active: null });
  });
});
```

## 5. `src/App.tsx`

Rule: when the **Chart** tab is active, behaviour is exactly as today. When an
**idea** tab is active, the chart shows the idea's symbol, timeframe, chart
type and drawings, and every change saves to the idea, never to the per-pair
file.

### 5a. Imports

```ts
import { IdeaTabs } from "./ideas/IdeaTabs";
import { IdeasPanel } from "./ideas/IdeasPanel";
import { IdeaNote } from "./ideas/IdeaNote";
import {
  closeTab, duplicateIdea, editIdea, ideaForImport, makeIdeaId, newIdea, openTab,
  type IdeaChanges, type IdeaTabsState, type TradeIdea,
} from "./ideas/model";
import { exportIdea, type IdeaList } from "./ideas/store";
```

### 5b. State (after `settings`)

```tsx
const tabs = settings.ideaTabs;
const setTabs = useCallback(
  (f: (t: IdeaTabsState) => IdeaTabsState) => setSettings((s) => ({ ...s, ideaTabs: f(s.ideaTabs) })),
  [],
);
// Open ideas, loaded in full. A ref mirrors the state so callbacks always see the latest.
const [openIdeas, setOpenIdeas] = useState<Record<string, TradeIdea>>({});
const openIdeasRef = useRef(openIdeas);
const putIdea = useCallback((idea: TradeIdea) => {
  openIdeasRef.current = { ...openIdeasRef.current, [idea.id]: idea };
  setOpenIdeas(openIdeasRef.current);
}, []);
const [ideaList, setIdeaList] = useState<IdeaList>({ ideas: [], broken: [] });
const [ideasPanel, setIdeasPanel] = useState(false);
const refreshIdeas = useCallback(() => engine.listIdeas().then(setIdeaList), []);
useEffect(() => void refreshIdeas(), [refreshIdeas]);

const activeIdea = tabs.active ? (openIdeas[tabs.active] ?? null) : null;

/** Every idea edit: new updatedAt, saved through the engine, list refreshed. */
const updateIdea = useCallback((id: string, changes: IdeaChanges) => {
  const cur = openIdeasRef.current[id];
  if (!cur) return Promise.resolve();
  const next = editIdea(cur, changes, Date.now());
  putIdea(next);
  return engine.saveIdea(next).then(refreshIdeas, () => setNotice("Could not save the idea."));
}, [putIdea, refreshIdeas]);
```

### 5c. Restore tabs after settings load

Inside the existing `engine.loadSettings().then((s) => { ... })`, after
`setSettings(s)`:

```ts
for (const id of s.ideaTabs.open) {
  engine.loadIdea(id).then(
    (idea) => (idea ? putIdea(idea) : setTabs((t) => closeTab(t, id))),
    (e: Error) => {
      setTabs((t) => closeTab(t, id));
      setNotice(e.message);
    },
  );
}
```

### 5d. What the chart shows

```tsx
// The idea's pair as a Pair: from the list when known, else a bare stand-in.
const ideaPair = useMemo<Pair | null>(() => {
  if (!activeIdea) return null;
  const s = activeIdea.symbol;
  return pairs.find((p) => p.symbol === s) ?? { symbol: s, base: s, quote: "", name: "", tickSize: 0.01, stepSize: 0 };
}, [activeIdea?.symbol, pairs]);
const viewPair = ideaPair ?? pair;
const viewTimeframe = activeIdea?.timeframe ?? timeframe;
const viewChartType = activeIdea?.chartType ?? settings.chartType;

const pickTimeframe = (tf: Timeframe) => (activeIdea ? void updateIdea(activeIdea.id, { timeframe: tf }) : setTimeframe(tf));
const pickChartType = (t: ChartType) => (activeIdea ? void updateIdea(activeIdea.id, { chartType: t }) : setChartType(t));
// Picking another pair while on an idea goes to the Chart tab with that pair;
// the idea keeps its own pair (its drawings are prices on that pair).
const pickPair = (p: Pair) => {
  if (activeIdea) setTabs((t) => ({ ...t, active: null }));
  setPair(p);
};
const view = useRef({ pickTimeframe, pickChartType, viewChartType });
view.current = { pickTimeframe, pickChartType, viewChartType };
```

Then use them:
- `<SymbolSearch current={viewPair} onPick={pickPair} … />`
- timeframe chips: `t.id === viewTimeframe`, `onClick={() => pickTimeframe(t.id)}`
- chart-type chips: `t === viewChartType`, `onClick={() => pickChartType(t)}`
- `<Chart pair={viewPair} timeframe={viewTimeframe} chartType={viewChartType} … />`
- keyboard handler: `C` → `view.current.pickChartType(nextChartType(view.current.viewChartType))`,
  digits → `view.current.pickTimeframe(tf.id)`.
- PositionSettings `quote={viewPair.quote}`.

### 5e. Drawings: one reducer, two kinds of workspace

The reducer's `symbol` field is only a tag saying whose drawings it holds.
Use `"BTCUSDT"` for the pair's file and `"idea:<id>"` for an idea (Binance
symbols never contain `:`).

```tsx
const workspace = activeIdea ? `idea:${activeIdea.id}` : pair.symbol;
```

Replace the load effect's body and deps:

```tsx
useEffect(() => {
  let current = true;
  loaded.current = null;
  setUnsaved(false);
  const idea = workspace.startsWith("idea:") ? openIdeasRef.current[workspace.slice(5)] : undefined;
  if (idea) {
    // The idea's own copy, already in memory.
    loaded.current = idea.drawings;
    dispatch({ type: "load", symbol: workspace, drawings: idea.drawings });
    return;
  }
  engine.loadDrawings(pair.symbol).then(/* unchanged, with symbol: workspace in both dispatches */);
  return () => {
    current = false;
  };
}, [workspace]);
```

Replace the save effect:

```tsx
useEffect(() => {
  if (!tools.symbol || tools.symbol !== workspace || tools.drag) return;
  if (loaded.current === null || tools.drawings === loaded.current) return;
  const save = tools.symbol.startsWith("idea:")
    ? updateIdea(tools.symbol.slice(5), { drawings: tools.drawings })
    : engine.saveDrawings(tools.symbol, tools.drawings);
  save.then(
    () => setUnsaved(false),
    () => {
      setUnsaved(true);
      setNotice("Could not save your drawings.");
    },
  );
}, [tools.symbol, tools.drawings, tools.drag, workspace, updateIdea]);
```

(`updateIdea` already shows its own notice and never rejects, so for ideas
`unsaved` stays false; good enough for the prototype.)

### 5f. Tab actions

```tsx
const saveAsIdea = async () => {
  const idea = newIdea(viewPair.symbol, viewTimeframe, viewChartType, tools.drawings, Date.now(), makeIdeaId());
  try {
    await engine.saveIdea(idea);
  } catch {
    return setNotice("Could not save the idea.");
  }
  putIdea(idea);
  setTabs((t) => openTab(t, idea.id));
  refreshIdeas();
};

const openIdea = async (id: string) => {
  if (!openIdeasRef.current[id]) {
    try {
      const idea = await engine.loadIdea(id);
      if (!idea) {
        setNotice("That idea no longer exists.");
        refreshIdeas();
        return;
      }
      putIdea(idea);
    } catch (e) {
      return setNotice((e as Error).message);
    }
  }
  setTabs((t) => openTab(t, id));
  setIdeasPanel(false);
};

const withIdea = async (id: string) => openIdeasRef.current[id] ?? (await engine.loadIdea(id));

const onDuplicate = async (id: string) => {
  const src = await withIdea(id).catch(() => null);
  if (!src) return setNotice("Could not read that idea.");
  await engine.saveIdea(duplicateIdea(src, Date.now(), makeIdeaId())).catch(() => setNotice("Could not save the copy."));
  refreshIdeas();
};

const onDelete = async (id: string) => {
  try {
    await engine.deleteIdea(id);
  } catch {
    return setNotice("Could not delete the idea.");
  }
  setTabs((t) => closeTab(t, id));
  refreshIdeas();
};

const onExport = async (id: string) => {
  const idea = await withIdea(id).catch(() => null);
  if (idea) exportIdea(idea);
  else setNotice("Could not read that idea.");
};

const onImportIdea = async (parsed: TradeIdea, skipped: number) => {
  const idea = ideaForImport(parsed, ideaList.ideas.map((i) => i.id).concat(ideaList.broken.map((b) => b.id)), makeIdeaId);
  try {
    await engine.saveIdea(idea);
  } catch {
    return setNotice("Could not save the imported idea.");
  }
  await refreshIdeas();
  setNotice(`Imported "${idea.title}"${skipped ? `, ${skipped} broken parts skipped` : ""}.`);
};
```

Note: the import id check includes `broken` ids too, so an import never
overwrites a file that merely failed to read.

### 5g. Render

```tsx
<div className="app has-idea-tabs">
  <header className="topbar">…</header>
  <IdeaTabs
    tabs={settings.ideaTabs.open.flatMap((id) => (openIdeas[id] ? [openIdeas[id]] : []))}
    active={activeIdea ? activeIdea.id : null}
    onSelect={(id) => setTabs((t) => ({ ...t, active: id }))}
    onClose={(id) => setTabs((t) => closeTab(t, id))}
    onNew={saveAsIdea}
    onRename={(id, title) => void updateIdea(id, { title })}
    onList={() => {
      refreshIdeas();
      setIdeasPanel(true);
    }}
  />
  <main className={activeIdea ? "workspace with-note" : "workspace"}>
    <Toolbar … />
    <Chart … />
    {activeIdea && (
      <IdeaNote key={activeIdea.id} value={activeIdea.note} onChange={(note) => void updateIdea(activeIdea.id, { note })} />
    )}
  </main>
  …
  {ideasPanel && (
    <IdeasPanel
      ideas={ideaList.ideas}
      broken={ideaList.broken}
      openIds={settings.ideaTabs.open}
      onOpen={openIdea}
      onDuplicate={onDuplicate}
      onDelete={onDelete}
      onExport={onExport}
      onImport={onImportIdea}
      onClose={() => setIdeasPanel(false)}
    />
  )}
</div>
```

- `IdeaNote`'s `onChange` closes over `activeIdea.id`; because of
  `key={activeIdea.id}` the note flushes to the right idea on unmount
  (tab switch) before the next one mounts.
- Status bar text: on an idea tab, show `saved in "<title>"` instead of
  "saved on this computer".
- Menu: optionally add "Ideas…" (opens the panel) and, on an idea tab,
  "Export this idea".

### 5h. Keyboard

In the global `onKey` handler:
- Escape list: add `ideasPanel` (`if (e.key === "Escape" && (menu || about || positionDialog || ideasPanel))` and `setIdeasPanel(false)`). The panel also handles Escape itself when focus is inside it (first Escape backs out of a delete question).
- Block other shortcuts while it is open: `if (positionDialog || ideasPanel) return;`
- Add `ideasPanel` to the effect's deps.
- Renaming a tab and typing a note are `INPUT`/`TEXTAREA`, so `isTyping` already keeps letters and digits from reaching the chart.

## 6. Click-through checklist (Untested until Ander does it)

1. "+" on the Chart tab: a new tab "BTCUSDT 1h" opens and shows the same drawings. Draw on it: the Chart tab's drawings don't change.
2. Double-click the tab: rename, Enter saves, Escape cancels.
3. Change timeframe and chart type on the idea: switch to Chart and back: each kept its own.
4. Close the idea tab: it is still in "Ideas". Reload the page: open tabs and the active one come back.
5. Ideas list: duplicate ("(copy)"), export, delete (asks first), import the exported file (new id, both listed).
6. In DevTools set `localStorage["teaktree.idea.bad"] = "{"`, open Ideas: the others list, "1 file could not be read" shows.
7. Dark and light mode.

## 7. Tabs vs windows: BLOCKED by design

Tear-out windows need the Tauri wrapper (not built yet). Only tabs are built.
To measure once Tauri exists:
- memory per extra window (each Tauri window on Windows is its own WebView2
  renderer process): Task Manager / `Get-Process msedgewebview2` working set,
  1 window vs 2 vs 4, same chart open;
- whether two windows can share one live Binance stream through the Rust
  engine (one WebSocket per symbol/timeframe, fanned out by Tauri events)
  instead of one socket per window;
- whether settings' `ideaTabs` needs a per-window shape (`windows: [{ tabs,
  active, bounds }]`): the tolerant parser makes that a safe later change.
