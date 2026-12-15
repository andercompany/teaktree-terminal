// The code editor: CodeMirror 6 (MIT), chosen over Monaco after measuring
// (see INTEGRATION.md): about 137 KB gzip against 803 KB, and it opens
// faster. Only the parts the script editor needs are loaded: line numbers,
// JavaScript colours, undo, bracket matching, and a highlight for the line
// an error points to. Colours are CSS variables, so dark/light mode switches
// without rebuilding the editor.

import { defaultKeymap, history, historyKeymap, indentWithTab } from "@codemirror/commands";
import { javascript } from "@codemirror/lang-javascript";
import { bracketMatching, HighlightStyle, indentOnInput, syntaxHighlighting } from "@codemirror/language";
import { EditorState, Prec, StateEffect, StateField, type Extension } from "@codemirror/state";
import {
  Decoration,
  type DecorationSet,
  drawSelection,
  EditorView,
  highlightActiveLine,
  highlightActiveLineGutter,
  highlightSpecialChars,
  keymap,
  lineNumbers,
} from "@codemirror/view";
import { tags as t } from "@lezer/highlight";

const setErrorLine = StateEffect.define<number | null>();

/** The line a run error points to, painted red until the next run. */
const errorLineField = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update(deco, tr) {
    deco = deco.map(tr.changes);
    for (const e of tr.effects) {
      if (!e.is(setErrorLine)) continue;
      const n = e.value;
      deco =
        n === null || n < 1 || n > tr.state.doc.lines
          ? Decoration.none
          : Decoration.set([Decoration.line({ class: "cm-error-line" }).range(tr.state.doc.line(n).from)]);
    }
    return deco;
  },
  provide: (f) => EditorView.decorations.from(f),
});

const setFlash = StateEffect.define<{ from: number; to: number } | null>();

/** A value a settings field just wrote into the code, lit up for a moment. */
const flashField = StateField.define<DecorationSet>({
  create: () => Decoration.none,
  update(deco, tr) {
    deco = deco.map(tr.changes);
    for (const e of tr.effects) {
      if (!e.is(setFlash)) continue;
      deco = e.value && e.value.to > e.value.from ? Decoration.set([Decoration.mark({ class: "cm-synced" }).range(e.value.from, e.value.to)]) : Decoration.none;
    }
    return deco;
  },
  provide: (f) => EditorView.decorations.from(f),
});

const FLASH_MS = 1200;

const colours = HighlightStyle.define([
  { tag: [t.keyword, t.controlKeyword, t.definitionKeyword, t.moduleKeyword, t.operatorKeyword, t.self], color: "var(--violet)" },
  { tag: [t.string, t.special(t.string), t.regexp], color: "var(--up)" },
  { tag: [t.number, t.bool, t.null, t.atom], color: "var(--amber)" },
  { tag: [t.lineComment, t.blockComment, t.comment], color: "var(--text-helper)", fontStyle: "italic" },
  { tag: [t.function(t.variableName), t.function(t.propertyName)], color: "var(--link)" },
  { tag: [t.operator, t.punctuation, t.bracket, t.separator], color: "var(--text-secondary)" },
  { tag: t.invalid, color: "var(--down)" },
]);

const look = EditorView.theme({
  "&": { height: "100%", fontSize: "13px", color: "var(--text-primary)", backgroundColor: "var(--background)" },
  "&.cm-focused": { outline: "none" },
  ".cm-scroller": { fontFamily: "var(--font-num)", lineHeight: "1.6" },
  ".cm-content": { caretColor: "var(--text-primary)", padding: "6px 0" },
  ".cm-cursor, .cm-dropCursor": { borderLeftColor: "var(--text-primary)" },
  ".cm-gutters": {
    backgroundColor: "var(--shell)",
    color: "var(--text-helper)",
    border: "none",
    borderRight: "1px solid var(--border-subtle)",
  },
  ".cm-lineNumbers .cm-gutterElement": { padding: "0 8px 0 10px" },
  ".cm-activeLine": { backgroundColor: "var(--grid)" },
  ".cm-activeLineGutter": { backgroundColor: "var(--grid)", color: "var(--text-primary)" },
  "&.cm-focused > .cm-scroller > .cm-selectionLayer .cm-selectionBackground, .cm-selectionBackground": {
    backgroundColor: "color-mix(in srgb, var(--link) 30%, transparent)",
  },
  ".cm-matchingBracket, &.cm-focused .cm-matchingBracket": {
    backgroundColor: "transparent",
    outline: "1px solid var(--border-strong)",
  },
  ".cm-error-line, .cm-error-line.cm-activeLine": { backgroundColor: "color-mix(in srgb, var(--down) 20%, transparent)" },
  ".cm-synced": { backgroundColor: "color-mix(in srgb, var(--amber) 35%, transparent)", outline: "1px solid var(--amber)" },
});

export interface CodeEditorCallbacks {
  /** Ctrl+Enter (Cmd+Enter on a Mac). */
  onRun(): void;
  /** Ctrl+S. */
  onSave(): void;
  /** The text changed (typing, paste, undo). */
  onChange(): void;
}

export interface CodeEditor {
  getText(): string;
  /** Replaces the text and starts a fresh undo history (a different script). */
  setText(text: string): void;
  /** Paints the line (1-based) an error points to, and scrolls to it; null clears it. */
  setErrorLine(line: number | null): void;
  /** Replaces part of the text (one undo step), scrolls to it and lights it up for a moment. */
  replace(from: number, to: number, text: string): void;
  focus(): void;
  destroy(): void;
}

export function createCodeEditor(parent: HTMLElement, text: string, cb: CodeEditorCallbacks): CodeEditor {
  const extensions: Extension[] = [
    lineNumbers(),
    highlightActiveLineGutter(),
    highlightSpecialChars(),
    history(),
    drawSelection(),
    indentOnInput(),
    bracketMatching(),
    highlightActiveLine(),
    syntaxHighlighting(colours),
    javascript(),
    errorLineField,
    flashField,
    look,
    EditorState.tabSize.of(2),
    // The panel is narrow: long lines wrap instead of scrolling sideways.
    EditorView.lineWrapping,
    EditorView.contentAttributes.of({ "aria-label": "Script code", spellcheck: "false" }),
    // Run and save win over every other key binding in the editor.
    Prec.highest(
      keymap.of([
        { key: "Mod-Enter", run: () => (cb.onRun(), true), preventDefault: true },
        { key: "Mod-s", run: () => (cb.onSave(), true), preventDefault: true },
      ]),
    ),
    keymap.of([...defaultKeymap, ...historyKeymap, indentWithTab]),
    EditorView.updateListener.of((u) => {
      if (u.docChanged) cb.onChange();
    }),
  ];
  const state = (doc: string) => EditorState.create({ doc, extensions });
  const view = new EditorView({ state: state(text), parent });
  let flashTimer: ReturnType<typeof setTimeout> | undefined;

  return {
    getText: () => view.state.doc.toString(),
    setText: (doc) => view.setState(state(doc)),
    setErrorLine(line) {
      const effects: StateEffect<unknown>[] = [setErrorLine.of(line)];
      if (line !== null && line >= 1 && line <= view.state.doc.lines) {
        effects.push(EditorView.scrollIntoView(view.state.doc.line(line).from, { y: "center" }));
      }
      view.dispatch({ effects });
    },
    replace(from, to, insert) {
      const end = from + insert.length;
      view.dispatch({
        changes: { from, to, insert },
        effects: [setFlash.of({ from, to: end }), EditorView.scrollIntoView(from, { y: "nearest" })],
      });
      clearTimeout(flashTimer);
      flashTimer = setTimeout(() => view.dispatch({ effects: setFlash.of(null) }), FLASH_MS);
    },
    focus: () => view.focus(),
    destroy: () => {
      clearTimeout(flashTimer);
      view.destroy();
    },
  };
}
