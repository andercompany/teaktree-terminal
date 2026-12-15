# Phase 5 integration: Text note boxes (replaces idea notes)

**Applied 2026-12-15.** Kept for the data format notes and the click-through checklist below.

Built and unit-tested already (no edits needed): `src/drawings/model.ts`, `src/drawings/tools.ts`,
`src/drawings/TextEditor.tsx`, `src/chart/textBox.ts`, `src/chart/DrawingsLayer.ts`,
`src/ideas/model.ts`, `src/components/Toolbar.tsx`, `src/components/StatusBar.tsx`,
`src/components/PropertiesPanel.tsx`.

The key is **N** ("note"). It is in `TOOL_KEYS` (reducer), so App's key handler already passes it
through; nothing to add there. The textarea is a `TEXTAREA`, so `isTyping` already keeps typed
letters away from the shortcuts.

Three files need edits: `src/components/Chart.tsx`, `src/App.tsx`, `src/engine/engine.test.ts`.

---

## 1. `src/components/Chart.tsx`

### 1a. Imports

Replace

```ts
import { selectedDrawing, type ToolEvent, type ToolState } from "../drawings/tools";
import { PropertiesPanel } from "./PropertiesPanel";
```

with

```ts
import { selectedDrawing, textBeingEdited, type ToolEvent, type ToolState } from "../drawings/tools";
import { PropertiesPanel } from "./PropertiesPanel";
import { TextEditor } from "../drawings/TextEditor";
```

### 1b. New prop: tell App when candles first arrive (for the old-note migration)

In `interface Props`, after `onIndicatorError: ...;` add

```ts
  /** The first candles for this pair and timeframe have arrived. Old idea notes become text boxes here. */
  onCandlesLoaded?: (symbol: string, timeframe: Timeframe, bars: Candle[]) => void;
```

In the function's destructured props, after `onIndicatorError,` add

```ts
  onCandlesLoaded,
```

Right after the two lines

```ts
  const onIndicatorErrorRef = useRef(onIndicatorError);
  onIndicatorErrorRef.current = onIndicatorError;
```

add

```ts
  const onCandlesLoadedRef = useRef(onCandlesLoaded);
  onCandlesLoadedRef.current = onCandlesLoaded;
```

In the candle-loading effect, replace

```ts
        bars = first;
        publish();
```

with

```ts
        bars = first;
        publish();
        onCandlesLoadedRef.current?.(pair.symbol, timeframe, bars);
```

### 1c. Repaint: hide the words of the note being typed (the editor shows them)

Replace

```ts
  useEffect(() => {
    layerRef.current?.setDrawings(tools.drawings, tools.draft, tools.selectedId);
  }, [tools.drawings, tools.draft, tools.selectedId]);
```

with

```ts
  useEffect(() => {
    layerRef.current?.setDrawings(tools.drawings, tools.draft, tools.selectedId, tools.textEditId);
  }, [tools.drawings, tools.draft, tools.selectedId, tools.textEditId]);
```

### 1d. Double-click a note to edit its text

In the pointer-input effect, after the `onUp` function add

```ts
    const onDblClick = (e: MouseEvent) => {
      const r = el.getBoundingClientRect();
      const hit = layer.findAt(e.clientX - r.left, e.clientY - r.top);
      const d = hit && toolsRef.current.drawings.find((x) => x.id === hit.id);
      if (d && d.kind === "text") dispatch({ type: "editText", id: d.id });
    };
```

and next to the other listeners

```ts
    el.addEventListener("dblclick", onDblClick, true);
```

```ts
      el.removeEventListener("dblclick", onDblClick, true);
```

(the first line goes with the `addEventListener` calls, the second inside the cleanup with the
`removeEventListener` calls).

### 1e. Show the text box

Before `return (` at the end, add

```ts
  // The text box for the note being typed, exactly over the note on the chart.
  const typing = textBeingEdited(tools);
  const typingBox = typing && layerRef.current ? layerRef.current.textBox(typing) : null;
```

and inside `<div className="chart-wrap">`, after the `PropertiesPanel` line, add

```tsx
      {typing && typingBox && (
        <TextEditor
          drawing={typing}
          box={typingBox}
          color={drawingPalette(THEMES[theme])[typing.style.color]}
          dispatch={dispatch}
        />
      )}
```

(`drawingPalette` and `THEMES` are already imported in Chart.tsx.)

---

## 2. `src/App.tsx`

### 2a. Remove the idea note panel

- Delete the import line `import { IdeaNote } from "./ideas/IdeaNote";`
- Delete the block

```tsx
        {activeIdea && (
          <IdeaNote key={activeIdea.id} value={activeIdea.note} onChange={(note) => void updateIdea(activeIdea.id, { note })} />
        )}
```

- In `<main className={["workspace", activeIdea && "with-note", scriptsPanel && "with-scripts"]...`
  drop `activeIdea && "with-note", ` (the panels worker may already have replaced this line; the
  point is: no space reserved for the note any more).
- Then delete `src/ideas/IdeaNote.tsx`, and the `.idea-note*` rules in `src/ideas/ideas.css`.

### 2b. Turn old notes into text boxes when the idea's candles first load

Add `migrateIdeaNote,` to the import list from `"./ideas/model"` (alphabetical, after `makeIdeaId,`).

After the `updateIdea` `useCallback` (it ends with `[putIdea, refreshIdeas],\n  );`), add

```ts
  // Old ideas had a separate note; it becomes one text box at the last candle,
  // once, the first time the idea's candles load. Nothing the trader wrote is lost.
  const activeIdeaIdRef = useRef<string | null>(null);
  activeIdeaIdRef.current = activeIdea?.id ?? null;
  const onCandlesLoaded = useCallback(
    (symbol: string, tf: Timeframe, bars: Candle[]) => {
      const id = activeIdeaIdRef.current;
      const idea = id ? openIdeasRef.current[id] : undefined;
      if (!idea || idea.symbol !== symbol || idea.timeframe !== tf || bars.length === 0) return;
      const last = bars[bars.length - 1];
      const moved = migrateIdeaNote(idea, { time: last.time, close: last.close }, crypto.randomUUID());
      if (!moved) return;
      putIdea(moved.idea);
      engine.saveIdea(moved.idea).then(refreshIdeas, () => setNotice("Could not save the idea."));
      if (toolsRef.current.symbol === `idea:${idea.id}`) dispatch({ type: "add", drawings: moved.added });
    },
    [putIdea, refreshIdeas],
  );
```

(`toolsRef`, `openIdeasRef`, `putIdea`, `refreshIdeas`, `engine`, `Candle`, `Timeframe` all exist
in App.tsx already. If `toolsRef` is declared below this point, move this block below it.)

On `<Chart ... />` add the prop

```tsx
          onCandlesLoaded={onCandlesLoaded}
```

Why this is safe: `migrateIdeaNote` returns an idea whose note is `""`, so a second call does
nothing (tested). If the reducer has not loaded the idea yet, the workspace effect reads
`openIdeasRef`, which `putIdea` has already updated with the box.

### 2c. (Optional, later) drop `note` from `IdeaChanges`

Once IdeaNote is gone nothing edits `note`. It can be removed from `IdeaChanges` in
`src/ideas/model.ts`; keep the `note` field on `TradeIdea` and in `parseIdeaFile` so old files
still migrate.

---

## 3. `src/engine/engine.test.ts` (three version numbers)

The drawings file is now version 3 and the idea file version 2. Change:

- line ~235: `version: 2, symbol: "BTCUSDT"` → `version: 3, symbol: "BTCUSDT"` (drawings file)
- line ~328: `format: "teaktree-idea", version: 1,` → `format: "teaktree-idea", version: 2,`
- line ~341: `JSON.stringify({ ...toIdeaFile(idea("future", 1000)), version: 2 })` → `version: 3`

Then `npx vitest run` should be fully green.

---

## Data format change

- Drawings file `teaktree-drawings` **version 3**: new kind `"text"`, 1 point (candle time + price),
  plus `text: { body: string, size: "small" | "medium" | "large", pointer: boolean }`.
  Version 1 and 2 files still open. A text drawing without a string `body` is skipped; a bad size
  or pointer falls back to medium / off.
- Idea file `teaktree-idea` **version 2**: drawings may contain text boxes; `note` is always `""`
  once migrated. Version-1 files still open and their note is moved into a box on first open.
- Older apps refuse version-3 drawings / version-2 idea files with "made by a newer version"
  instead of silently dropping the notes.

## Already verified (2026-12-14)

These exact edits were applied to a scratch copy of the project: `tsc` was clean for Chart.tsx and
App.tsx, `npx vitest run` gave 285/285 (before the right-edge tests were added), and a headless
Chrome click-through passed steps 1–10 below with no console errors (migration, one box after
reload, N + type two lines + Esc, empty note removed, double-click edit, P/A/W, drag, Delete).

## Known limits (not done)

- **No undo.** There is no undo in the drawings reducer today, for any drawing; the text tool has
  none either.
- While typing, scrolling the chart with the wheel moves the note but not the open text box (the
  properties window behaves the same). A click on the chart finishes typing.
- Each keystroke changes the drawings, so the existing save effect saves on every keystroke (cheap
  in browser storage). A note abandoned mid-typing by closing the app is saved as typed so far.

## Click-through checklist for Ander

1. Press **N**. The status bar says "Note: click where it goes, then type". Click on the chart.
2. A box opens where you clicked. Type two lines (Enter makes a new line). Press **Esc**.
   The note stays on the chart, outlined (selected). Status bar shows Enter / P / Del / Esc.
3. Scroll and zoom the chart: the note stays on its candle and price.
4. Drag the note: it moves.
5. Double-click the note: the text box opens again with your words. Change them, click elsewhere.
6. Select the note, press **P**: Colour 1–6, **W** size (S/M/L), **A** arrow on/off, **E** edit text.
   Turn the arrow on: the box moves up-right (up-left near the right edge) with a line pointing to
   the pinned spot.
7. Press **N**, click, then press Esc without typing: no empty box is left behind.
8. Select a note, press **Del**: it is gone.
9. Hover the **N** button in the left toolbar: tooltip "Text note (N)".
10. Old notes: open an idea that had a note before this update. A box with the full note appears
    at the last candle (to its left, since there is no room on the right). A very long note shows
    16 lines ending in "…"; double-click shows all of it. Reload: still one box, not two. The note panel under the chart is gone.
11. Reload the app: all notes are still there, same words, size, colour and arrow.
