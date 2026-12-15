// The script editor: a panel on the right of the chart. A list of saved
// scripts, the code, a Run button, the error line and a settings form made
// from the script's inputs. Props only: the parent passes the storage
// commands and a run() bound to the current chart's candles, and draws
// results on the chart (onApply). This file never touches the runner, the
// engine or the chart.
//
// Saving: Run saves first (Run = save + show on chart). Ctrl+S saves without
// running. Switching scripts and closing the panel save unsaved changes, so
// nothing typed is lost.

import { useCallback, useEffect, useRef, useState, type KeyboardEvent as ReactKeyboardEvent } from "react";
import type { IndicatorMeta, IndicatorUse, InputSpec, InputValue, RunResult, ScriptFile } from "../indicators/contract";
import { DRAWING_COLORS, type DrawingColor } from "../drawings/model";
import { Kbd } from "../components/Kbd";
import { createCodeEditor, type CodeEditor } from "./codeEditor";
import { cleanName } from "./model";
import { setInputDefault } from "./inputSync";
import { exportScript, importScript, type ScriptList, type ScriptStorage } from "./store";
import { scriptFromTemplate, TEMPLATES } from "./templates";
import "./scripts.css";

export type RunOk = Extract<RunResult, { ok: true }>;
type RunError = Extract<RunResult, { ok: false }>["error"];
export type Inputs = Record<string, InputValue>;

export interface ScriptEditorProps {
  /** The four engine commands (the engine itself, once it has them). */
  storage: ScriptStorage;
  /** Runs a script on the current chart's candles. Must not throw (the runner contract). */
  run(source: string, inputs: Inputs): Promise<RunResult>;
  /** A run succeeded: put the script on the chart (or update it) with these inputs and this result. */
  onApply(script: ScriptFile, inputs: Inputs, result: RunOk): void;
  /** The indicators on the current chart. */
  uses: IndicatorUse[];
  onToggleVisible(scriptId: string): void;
  /** Takes it off the chart; the script stays saved. Also called when a script is deleted. */
  onRemoveFromChart(scriptId: string): void;
  onClose(): void;
  /** Open this script, e.g. the indicator whose { } was clicked. A new object opens it again, even if it is the same id. */
  openRequest?: { id: string } | null;
}

/** CSS colour for each colour name; CSS variables, so they follow the theme. */
const SWATCH: Record<DrawingColor, string> = {
  default: "var(--text-primary)",
  blue: "var(--link)",
  green: "var(--up)",
  red: "var(--down)",
  amber: "var(--amber)",
  violet: "var(--violet)",
};

const KIND_LABEL: Record<RunError["kind"], string> = {
  syntax: "Code error",
  runtime: "Error",
  timeout: "Stopped",
  memory: "Stopped",
};

/** "Line 4: x is not defined", or the message alone when the error has no line. */
export function errorText(e: RunError): string {
  return e.line ? `Line ${e.line}: ${e.message}` : `${KIND_LABEL[e.kind]}: ${e.message}`;
}

const INPUT_DEBOUNCE_MS = 250;

export function ScriptEditor({ storage, run, onApply, uses, onToggleVisible, onRemoveFromChart, onClose, openRequest }: ScriptEditorProps) {
  const [list, setList] = useState<ScriptList | null>(null);
  const [current, setCurrent] = useState<ScriptFile | null>(null);
  const [dirty, setDirty] = useState(false);
  const [inputs, setInputs] = useState<Inputs>({});
  const [meta, setMeta] = useState<IndicatorMeta | null>(null);
  /** The settings the last good run declared, to see which defaults the code changed. */
  const metaRef = useRef<IndicatorMeta | null>(null);
  /** Bumped when the code moves a field's value, so the number fields show it. */
  const [fieldRev, setFieldRev] = useState(0);
  const [error, setError] = useState<RunError | null>(null);
  const [running, setRunning] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [newMenu, setNewMenu] = useState(false);
  const [renaming, setRenaming] = useState(false);
  const [confirmDelete, setConfirmDelete] = useState(false);

  const editorHost = useRef<HTMLDivElement>(null);
  const editor = useRef<CodeEditor | null>(null);
  const importInput = useRef<HTMLInputElement>(null);
  // The CodeMirror key bindings are made once, so they read the latest state through refs.
  const currentRef = useRef(current);
  currentRef.current = current;
  const dirtyRef = useRef(false);
  const inputsRef = useRef(inputs);
  inputsRef.current = inputs;
  const usesRef = useRef(uses);
  usesRef.current = uses;
  const runSeq = useRef(0);
  const inputTimer = useRef<ReturnType<typeof setTimeout> | null>(null);

  const markDirty = (d: boolean) => {
    dirtyRef.current = d;
    setDirty(d);
  };

  const refresh = useCallback(async () => {
    try {
      setList(await storage.listScripts());
    } catch (e) {
      setNotice(`Could not list your scripts: ${(e as Error).message}`);
    }
  }, [storage]);

  /** Saves the open script if it changed (or a patch is given). Returns what is saved, or null on failure. */
  const save = useCallback(
    async (patch?: Partial<Pick<ScriptFile, "name">>): Promise<ScriptFile | null> => {
      const cur = currentRef.current;
      if (!cur) return null;
      if (!dirtyRef.current && !patch) return cur;
      const next: ScriptFile = { ...cur, ...patch, source: editor.current?.getText() ?? cur.source, updatedAt: Date.now() };
      try {
        await storage.saveScript(next);
      } catch (e) {
        setNotice(`Not saved: ${(e as Error).message}`);
        return null;
      }
      currentRef.current = next;
      setCurrent(next);
      markDirty(false);
      void refresh();
      return next;
    },
    [storage, refresh],
  );

  /**
   * Saves, runs, and (if it worked and `apply`) shows the result on the chart.
   * Only the newest run's answer is used, so fast input changes never paint an old result.
   */
  const runNow = useCallback(
    async (apply = true) => {
      const script = await save();
      if (!script) return;
      const seq = ++runSeq.current;
      const values = inputsRef.current;
      setRunning(true);
      let result: RunResult;
      try {
        result = await run(script.source, values);
      } catch (e) {
        // The runner promises never to throw; if one does, show it like any other error.
        result = { ok: false, error: { kind: "runtime", message: (e as Error)?.message ?? String(e) } };
      }
      if (seq !== runSeq.current) return;
      setRunning(false);
      if (result.ok) {
        // A default changed in the code: its field (and the chart) take the new value.
        const before = metaRef.current?.inputs;
        const moved: Inputs = {};
        for (const spec of result.meta.inputs) {
          const old = before?.find((s) => s.id === spec.id && s.type === spec.type);
          if (old && old.default !== spec.default && values[spec.id] !== spec.default) moved[spec.id] = spec.default;
        }
        metaRef.current = result.meta;
        setMeta(result.meta);
        setError(null);
        editor.current?.setErrorLine(null);
        if (Object.keys(moved).length) {
          inputsRef.current = { ...values, ...moved };
          setInputs(inputsRef.current);
          setFieldRev((n) => n + 1);
          void runRef.current(apply);
          return;
        }
        if (apply) onApply(script, values, result);
      } else {
        setError(result.error);
        editor.current?.setErrorLine(result.error.line ?? null);
      }
    },
    [save, run, onApply],
  );
  const runRef = useRef(runNow);
  runRef.current = runNow;
  const saveRef = useRef(save);
  saveRef.current = save;

  /** Shows a script in the editor. Runs it once to learn its settings; redraws it only if it is on the chart. */
  const show = useCallback((script: ScriptFile) => {
    currentRef.current = script;
    setCurrent(script);
    markDirty(false);
    setRenaming(false);
    setConfirmDelete(false);
    metaRef.current = null;
    setMeta(null);
    setError(null);
    const use = usesRef.current.find((u) => u.scriptId === script.id);
    inputsRef.current = use?.inputs ?? {};
    setInputs(inputsRef.current);
    editor.current?.setText(script.source);
    void runRef.current(Boolean(use));
  }, []);

  const open = useCallback(
    async (id: string) => {
      if (id === currentRef.current?.id) return;
      await saveRef.current();
      try {
        const script = await storage.loadScript(id);
        if (!script) {
          setNotice("That script no longer exists.");
          void refresh();
          return;
        }
        show(script);
      } catch (e) {
        setNotice((e as Error).message);
      }
    },
    [storage, refresh, show],
  );

  const createFrom = async (templateIndex: number) => {
    setNewMenu(false);
    await saveRef.current();
    const script = scriptFromTemplate(TEMPLATES[templateIndex]);
    try {
      await storage.saveScript(script);
    } catch (e) {
      return setNotice(`Not saved: ${(e as Error).message}`);
    }
    void refresh();
    show(script);
  };

  const onImportFile = async (file: File) => {
    const r = importScript(await file.text());
    if (!r.ok) return setNotice(r.error);
    await saveRef.current();
    try {
      await storage.saveScript(r.script);
    } catch (e) {
      return setNotice(`Not saved: ${(e as Error).message}`);
    }
    void refresh();
    show(r.script);
    setNotice(`Imported “${r.script.name}”.`);
  };

  const remove = async () => {
    const cur = currentRef.current;
    if (!cur) return;
    try {
      await storage.deleteScript(cur.id);
    } catch (e) {
      return setNotice(`Not deleted: ${(e as Error).message}`);
    }
    if (usesRef.current.some((u) => u.scriptId === cur.id)) onRemoveFromChart(cur.id);
    currentRef.current = null;
    setCurrent(null);
    markDirty(false);
    setConfirmDelete(false);
    metaRef.current = null;
    setMeta(null);
    setError(null);
    editor.current?.setText("");
    void refresh();
  };

  const changeInput = (id: string, value: InputValue) => {
    const next = { ...inputsRef.current, [id]: value };
    inputsRef.current = next;
    setInputs(next);
    // The code follows the field: its default becomes this value, lit up for a moment.
    const ed = editor.current;
    const edit = ed && setInputDefault(ed.getText(), id, value);
    if (ed && edit) ed.replace(edit.from, edit.oldTo, edit.text);
    if (inputTimer.current) clearTimeout(inputTimer.current);
    inputTimer.current = setTimeout(() => void runRef.current(true), INPUT_DEBOUNCE_MS);
  };

  // The editor is made once and reused for every script.
  useEffect(() => {
    const ed = createCodeEditor(editorHost.current!, "", {
      onRun: () => void runRef.current(true),
      onSave: () => void saveRef.current(),
      onChange: () => {
        if (!dirtyRef.current) markDirty(true);
      },
    });
    editor.current = ed;
    return () => {
      // Closing the panel keeps what was typed.
      if (inputTimer.current) clearTimeout(inputTimer.current);
      void saveRef.current();
      ed.destroy();
      editor.current = null;
    };
  }, []);

  // First list.
  useEffect(() => {
    void refresh();
  }, [refresh]);
  // A script asked for from outside (the legend's { }).
  useEffect(() => {
    if (openRequest) void open(openRequest.id);
  }, [openRequest]);

  useEffect(() => {
    if (!notice) return;
    const t = setTimeout(() => setNotice(null), 5000);
    return () => clearTimeout(t);
  }, [notice]);

  // Keys typed in the panel stay in the panel, so typing in a field never
  // switches a drawing tool. Escape and Ctrl/Cmd shortcuts still reach the app.
  const onKeyDown = (e: ReactKeyboardEvent) => {
    if ((e.ctrlKey || e.metaKey) && e.key === "Enter") {
      e.stopPropagation();
      // The code editor handles its own Ctrl+Enter (and marks it handled).
      if (!e.defaultPrevented) {
        e.preventDefault();
        void runNow(true);
      }
      return;
    }
    if (e.key === "Escape") {
      if (newMenu || renaming || confirmDelete) {
        e.stopPropagation();
        setNewMenu(false);
        setRenaming(false);
        setConfirmDelete(false);
      }
      return;
    }
    if (!e.ctrlKey && !e.metaKey && !e.altKey) e.stopPropagation();
  };

  const use = current ? uses.find((u) => u.scriptId === current.id) : undefined;
  const onChart = new Map(uses.map((u) => [u.scriptId, u]));

  return (
    <aside className="scripts-panel" aria-label="Script editor" onKeyDown={onKeyDown}>
      <div className="scripts-header">
        <h2>Scripts</h2>
        <div className="scripts-header-actions">
          <div className="scripts-menu-wrap">
            <button className="chip" aria-expanded={newMenu} onClick={() => setNewMenu((m) => !m)}>
              New
            </button>
            {newMenu && (
              <div className="menu scripts-new-menu" role="menu">
                {TEMPLATES.map((t, i) => (
                  <button key={t.id} role="menuitem" onClick={() => void createFrom(i)}>
                    {t.name}
                  </button>
                ))}
              </div>
            )}
          </div>
          <button className="chip" onClick={() => importInput.current?.click()}>
            Import
          </button>
          <button className="close" aria-label="Close the script editor" onClick={onClose}>
            ×
          </button>
        </div>
        <input
          ref={importInput}
          type="file"
          accept="application/json,.json"
          hidden
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) void onImportFile(f);
            e.target.value = "";
          }}
        />
      </div>

      <ul className="scripts-list" aria-label="Saved scripts">
        {list && list.scripts.length === 0 && <li className="scripts-empty">No scripts yet. New starts from a template.</li>}
        {list?.scripts.map((s) => {
          const u = onChart.get(s.id);
          return (
            <li key={s.id} className={s.id === current?.id ? "on" : ""}>
              <button className="scripts-open" onClick={() => void open(s.id)} title={`Edited ${new Date(s.updatedAt).toLocaleString()}`}>
                {s.name}
              </button>
              {u && (
                <span className="scripts-row-actions">
                  <button
                    className="chip"
                    aria-pressed={!u.visible}
                    aria-label={`${u.visible ? "Hide" : "Show"} ${s.name} on the chart`}
                    onClick={() => onToggleVisible(s.id)}
                  >
                    {u.visible ? "Hide" : "Show"}
                  </button>
                  <button className="chip" aria-label={`Remove ${s.name} from the chart`} title="Remove from the chart (the script stays saved)" onClick={() => onRemoveFromChart(s.id)}>
                    ×
                  </button>
                </span>
              )}
            </li>
          );
        })}
      </ul>
      {list && list.broken.length > 0 && (
        <div className="scripts-broken" role="status">
          {list.broken.length === 1 ? "1 script file" : `${list.broken.length} script files`} could not be read and{" "}
          {list.broken.length === 1 ? "is" : "are"} not shown:
          <ul>
            {list.broken.map((b) => (
              <li key={b.id}>
                <span className="num">{b.id}</span>: {b.error}
              </li>
            ))}
          </ul>
        </div>
      )}

      <div className="scripts-toolbar" hidden={!current}>
        {renaming && current ? (
          <input
            className="scripts-rename"
            aria-label="Script name"
            defaultValue={current.name}
            autoFocus
            maxLength={80}
            onBlur={(e) => {
              setRenaming(false);
              const name = cleanName(e.target.value);
              if (name !== current.name) void save({ name });
            }}
            onKeyDown={(e) => {
              if (e.key === "Enter") e.currentTarget.blur();
            }}
          />
        ) : (
          <button className="scripts-name" title="Rename" onClick={() => setRenaming(true)}>
            {current?.name}
            {dirty && <span className="scripts-dirty" title="Unsaved changes (Ctrl+S saves, Run saves)"> ●</span>}
          </button>
        )}
        <span className="spacer" />
        {confirmDelete ? (
          <span className="scripts-confirm">
            Delete for good?
            <button className="chip danger" onClick={() => void remove()}>
              Delete
            </button>
            <button className="chip" autoFocus onClick={() => setConfirmDelete(false)}>
              Keep
            </button>
          </span>
        ) : (
          <>
            <button className="chip" onClick={() => current && exportScript({ ...current, source: editor.current?.getText() ?? current.source })}>
              Export
            </button>
            <button className="chip" onClick={() => setConfirmDelete(true)}>
              Delete
            </button>
          </>
        )}
        <button className="chip accent scripts-run" disabled={!current} onClick={() => void runNow(true)} title="Save and show on the chart">
          {running ? "Running…" : use ? "Run" : "Run · add to chart"} <Kbd>Ctrl ↵</Kbd>
        </button>
      </div>

      <div className="scripts-code">
        <div ref={editorHost} className="scripts-editor" hidden={!current} />
        {!current && <p className="scripts-placeholder">Open a script from the list, or start one with New.</p>}
      </div>

      {current && (
        <div className={`scripts-error ${error ? "bad" : ""}`} role="status" aria-live="polite">
          {error ? errorText(error) : running ? "Running…" : meta ? "No errors." : " "}
        </div>
      )}

      {current && meta && meta.inputs.length > 0 && (
        <form className="scripts-inputs" aria-label="Script settings" onSubmit={(e) => e.preventDefault()}>
          <h3>Settings</h3>
          {meta.inputs.map((spec) => (
            // Keyed by script too, so a field never shows the previous script's value.
            <InputField key={`${current.id}:${spec.id}:${fieldRev}`} spec={spec} value={inputs[spec.id]} onChange={(v) => changeInput(spec.id, v)} />
          ))}
        </form>
      )}

      {notice && <div className="scripts-notice">{notice}</div>}
    </aside>
  );
}

/** One settings field, made from what the script declared. */
function InputField({ spec, value, onChange }: { spec: InputSpec; value: InputValue | undefined; onChange: (v: InputValue) => void }) {
  const id = `script-input-${spec.id}`;
  switch (spec.type) {
    case "number": {
      const v = typeof value === "number" ? value : spec.default;
      return (
        <label className="scripts-field" htmlFor={id}>
          <span>{spec.title}</span>
          <input
            id={id}
            type="number"
            className="num"
            defaultValue={v}
            min={spec.min}
            max={spec.max}
            step={spec.step ?? "any"}
            onChange={(e) => {
              const n = e.target.valueAsNumber;
              if (Number.isFinite(n)) onChange(n);
            }}
          />
        </label>
      );
    }
    case "bool": {
      const v = typeof value === "boolean" ? value : spec.default;
      return (
        <label className="scripts-field scripts-check" htmlFor={id}>
          <input id={id} type="checkbox" checked={v} onChange={(e) => onChange(e.target.checked)} />
          <span>{spec.title}</span>
        </label>
      );
    }
    case "choice": {
      const v = typeof value === "string" && spec.options.includes(value) ? value : spec.default;
      return (
        <label className="scripts-field" htmlFor={id}>
          <span>{spec.title}</span>
          <select id={id} value={v} onChange={(e) => onChange(e.target.value)}>
            {spec.options.map((o) => (
              <option key={o} value={o}>
                {o}
              </option>
            ))}
          </select>
        </label>
      );
    }
    case "color": {
      const v = typeof value === "string" && value ? value : spec.default;
      const custom = !DRAWING_COLORS.includes(v as DrawingColor);
      return (
        <div className="scripts-field" role="group" aria-label={spec.title}>
          <span>{spec.title}</span>
          <div className="swatches">
            {DRAWING_COLORS.map((c) => (
              <button key={c} type="button" className={`swatch ${v === c ? "on" : ""}`} aria-label={`${c} colour`} aria-pressed={v === c} onClick={() => onChange(c)}>
                <i style={{ background: SWATCH[c] }} />
              </button>
            ))}
            {custom && (
              <span className="swatch on" title={v}>
                <i style={{ background: v }} />
              </span>
            )}
          </div>
        </div>
      );
    }
  }
}
