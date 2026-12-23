import { lazy, Suspense, useCallback, useEffect, useMemo, useReducer, useRef, useState } from "react";
import { TIMEFRAMES, type FeedStatus, type Pair, type Timeframe } from "./data/source";
import { parseDrawingsFile } from "./drawings/model";
import { exportDrawings } from "./drawings/store";
import type { Drawing } from "./drawings/model";
import { engine } from "./engine";
import { initialToolState, toolReducer, type ToolEvent, type ToolState } from "./drawings/tools";
import { Chart } from "./components/Chart";
import { SymbolSearch } from "./components/SymbolSearch";
import { Toolbar } from "./components/Toolbar";
import { StatusBar } from "./components/StatusBar";
import { About } from "./components/About";
import { TeaktreeMark } from "./components/TeaktreeMark";
import { PositionSettings } from "./components/PositionSettings";
import { ChartSettings } from "./components/ChartSettings";
import { IdeaTabs } from "./ideas/IdeaTabs";
import { IdeasPanel } from "./ideas/IdeasPanel";
import type { Model } from "flexlayout-react";
import { Workspace } from "./layout/Workspace";
import { hideScripts, isShowing, modelFrom, openIdeas as openIdeasPanel, saveLayout, toggleScripts, toggleTape } from "./layout/actions";
import { TapePanel } from "./tape/TapePanel";
import {
  closeTab,
  duplicateIdea,
  editIdea,
  ideaForImport,
  makeIdeaId,
  migrateIdeaNote,
  newIdea,
  openTab,
  type IdeaChanges,
  type IdeaTabsState,
  type TradeIdea,
} from "./ideas/model";
import { exportIdea, type IdeaList } from "./ideas/store";
import { createIndicatorRunner } from "./indicators/runner";
import type { IndicatorUse, PlotStyle, ScriptFile } from "./indicators/contract";
import type { ChartIndicator, IndicatorError } from "./chart/indicatorFeed";
import type { Candle } from "./data/source";
import { CVD_SCRIPT_ID, CVD_TEMPLATE, ensureScript } from "./scripts/templates";

// CodeMirror (~137 KB gzip) loads only when the script editor first opens.
// Import nothing else from ./scripts/ScriptEditor or ./scripts/codeEditor here,
// or the editor joins the first load.
const ScriptEditor = lazy(() => import("./scripts/ScriptEditor").then((m) => ({ default: m.ScriptEditor })));

// One script sandbox for the whole app.
const runner = createIndicatorRunner();
import { marketProfileFits } from "./profile/tpo";
import { chartColors, THEMES, type Theme } from "./theme";
import { bigTrade, CHART_TYPES, DEFAULT_SETTINGS, nextChartType, type ChartType, type Settings } from "./settings";

const CHART_TYPE_LABEL: Record<ChartType, string> = { candles: "Candles", line: "Line", area: "Area" };
const chartIcon = (d: string) => (
  <svg viewBox="0 0 20 20" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.5">
    <path d={d} />
  </svg>
);
const CHART_TYPE_ICON: Record<ChartType, ReturnType<typeof chartIcon>> = {
  candles: chartIcon("M6 3v14M4 6h4v7H4zM14 4v12M12 8h4v5h-4z"),
  line: chartIcon("M2 15l5-6 4 3 7-8"),
  area: chartIcon("M2 15l5-6 4 3 7-8v13H2z"),
};

const DEFAULT_PAIR: Pair = { symbol: "BTCUSDT", base: "BTC", quote: "USDT", name: "Bitcoin", tickSize: 0.01, stepSize: 0.00001 };

function remembered<T>(key: string, fallback: T): T {
  try {
    const v = localStorage.getItem(key);
    return v ? (JSON.parse(v) as T) : fallback;
  } catch {
    return fallback;
  }
}

const STATUS_TEXT: Record<FeedStatus | "error", string> = {
  connecting: "connecting",
  live: "live",
  reconnecting: "reconnecting",
  error: "offline",
};

/** B and M switch the volume profile and the market profile. */
const PROFILE_KEYS: Record<string, "volumeProfile" | "marketProfile"> = { b: "volumeProfile", m: "marketProfile" };
const VOLUME_PROFILE_NOTE =
  "Volume at each price over the candles on screen. Exact, from every trade, when up to 300,000 trades are on screen " +
  "(about the last few hours of a busy pair on 1m). With more, it is an estimate: each candle's volume is spread " +
  "evenly between its low and high. The top of the profile says which one you see.";
const MARKET_PROFILE_NOTE =
  "One letter per half hour (UTC days), in every price it traded at. Amber row: most letters (POC). " +
  "Bright rows: value area (70%). Bar on the left: first hour (initial balance). 1h charts and lower.";

const isTyping = (el: EventTarget | null) =>
  el instanceof HTMLElement && (el.tagName === "INPUT" || el.tagName === "TEXTAREA" || el.isContentEditable);

export function App() {
  const [pair, setPair] = useState<Pair>(() => ({ ...DEFAULT_PAIR, ...remembered("teaktree.pair", DEFAULT_PAIR) }));
  const [timeframe, setTimeframe] = useState<Timeframe>(() => remembered("teaktree.timeframe", "1h"));
  const [theme, setTheme] = useState<Theme>(() => remembered("teaktree.theme", "dark"));
  const [pairs, setPairs] = useState<Pair[]>([]);
  const [status, setStatus] = useState<FeedStatus | "error">("connecting");
  const [menu, setMenu] = useState(false);
  const [about, setAbout] = useState(false);
  const [positionDialog, setPositionDialog] = useState(false);
  const [settingsDialog, setSettingsDialog] = useState(false);
  // Settings come from the engine; saving starts only after they have loaded,
  // so the defaults never overwrite a saved file.
  const [settings, setSettings] = useState<Settings>(DEFAULT_SETTINGS);
  const settingsLoaded = useRef(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [tools, dispatch] = useReducer((s: ToolState, e: ToolEvent) => toolReducer(s, e), initialToolState);
  const importInput = useRef<HTMLInputElement>(null);
  const searchInput = useRef<HTMLInputElement>(null);
  const toolsRef = useRef(tools);
  toolsRef.current = tools;

  // Remember the last view.
  useEffect(() => localStorage.setItem("teaktree.pair", JSON.stringify(pair)), [pair]);
  useEffect(() => localStorage.setItem("teaktree.timeframe", JSON.stringify(timeframe)), [timeframe]);
  useEffect(() => {
    localStorage.setItem("teaktree.theme", JSON.stringify(theme));
    const root = document.documentElement.style;
    for (const [k, v] of Object.entries(THEMES[theme])) root.setProperty(`--${k}`, v);
    document.documentElement.dataset.theme = theme;
  }, [theme]);

  // The panel layout comes with the settings; the workspace renders once it is known,
  // so the chart is made once, in its saved place.
  const [layout, setLayout] = useState<Model | null>(null);
  const layoutRef = useRef(layout);
  layoutRef.current = layout;
  const workspaceSize = () => ({ width: window.innerWidth - 44, height: window.innerHeight - 110 });

  useEffect(() => {
    engine.loadSettings().then((s) => {
      settingsLoaded.current = true;
      setLayout(modelFrom(s.layout, workspaceSize()));
      setSettings(s);
      // Reopen the tabs that were open last time; a deleted or broken idea just closes.
      for (const id of s.ideaTabs.open) {
        engine.loadIdea(id).then(
          (idea) => (idea ? putIdea(idea) : setTabs((t) => closeTab(t, id))),
          (e: Error) => {
            setTabs((t) => closeTab(t, id));
            setNotice(e.message);
          },
        );
      }
    }, () => setLayout(modelFrom(null, workspaceSize())));
  }, []);
  useEffect(() => {
    if (!settingsLoaded.current) return;
    engine.saveSettings(settings).catch(() => setNotice("Could not save your settings."));
  }, [settings]);
  const setChartType = useCallback((chartType: ChartType) => setSettings((s) => ({ ...s, chartType })), []);
  const toggleProfile = useCallback(
    (key: "volumeProfile" | "marketProfile") => setSettings((s) => ({ ...s, [key]: !s[key] })),
    [],
  );
  const risk = useMemo(
    () => ({ accountSize: settings.accountSize, riskPct: settings.riskPct }),
    [settings.accountSize, settings.riskPct],
  );

  // ---- Trade ideas: tabs over the plain chart ("Chart" = the pair's own drawings file).
  const tabs = settings.ideaTabs;
  const setTabs = useCallback(
    (f: (t: IdeaTabsState) => IdeaTabsState) => setSettings((s) => ({ ...s, ideaTabs: f(s.ideaTabs) })),
    [],
  );
  // Open ideas, loaded in full. The ref mirrors the state so callbacks always see the latest.
  const [openIdeas, setOpenIdeas] = useState<Record<string, TradeIdea>>({});
  const openIdeasRef = useRef(openIdeas);
  const putIdea = useCallback((idea: TradeIdea) => {
    openIdeasRef.current = { ...openIdeasRef.current, [idea.id]: idea };
    setOpenIdeas(openIdeasRef.current);
  }, []);
  const [ideaList, setIdeaList] = useState<IdeaList>({ ideas: [], broken: [] });
  const refreshIdeas = useCallback(() => engine.listIdeas().then(setIdeaList), []);
  useEffect(() => void refreshIdeas(), [refreshIdeas]);
  const activeIdea = tabs.active ? (openIdeas[tabs.active] ?? null) : null;

  /** Every idea edit: new updatedAt, saved through the engine, list refreshed. Never rejects. */
  const updateIdea = useCallback(
    (id: string, changes: IdeaChanges) => {
      const cur = openIdeasRef.current[id];
      if (!cur) return Promise.resolve();
      const next = editIdea(cur, changes, Date.now());
      putIdea(next);
      return engine.saveIdea(next).then(refreshIdeas, () => setNotice("Could not save the idea."));
    },
    [putIdea, refreshIdeas],
  );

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

  // What the chart shows: the active idea's view, or the plain chart's.
  const ideaPair = useMemo<Pair | null>(() => {
    if (!activeIdea) return null;
    const sym = activeIdea.symbol;
    return pairs.find((p) => p.symbol === sym) ?? { symbol: sym, base: sym, quote: "", name: "", tickSize: 0.01, stepSize: 0 };
  }, [activeIdea?.symbol, pairs]);
  const viewPair = ideaPair ?? pair;
  const viewTimeframe = activeIdea?.timeframe ?? timeframe;
  const viewChartType = activeIdea?.chartType ?? settings.chartType;
  const pickTimeframe = (tf: Timeframe) => (activeIdea ? void updateIdea(activeIdea.id, { timeframe: tf }) : setTimeframe(tf));
  const pickChartType = (t: ChartType) => (activeIdea ? void updateIdea(activeIdea.id, { chartType: t }) : setChartType(t));
  // Another pair while on an idea goes to the Chart tab: the idea's drawings are prices on its own pair.
  const pickPair = (p: Pair) => {
    if (activeIdea) setTabs((t) => ({ ...t, active: null }));
    setPair(p);
  };
  const view = useRef({ pickTimeframe, pickChartType, viewChartType });
  view.current = { pickTimeframe, pickChartType, viewChartType };
  // ---- Indicators on the chart in view: an idea tab uses the idea's own list, the Chart tab the settings' list.
  const candlesRef = useRef<Candle[]>([]);
  /** Saved scripts used on the chart in view: id → file, or null if missing/unreadable. */
  const [scriptFiles, setScriptFiles] = useState<Record<string, ScriptFile | null>>({});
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
        return f ? [{ scriptId: u.scriptId, source: f.source, inputs: u.inputs, visible: u.visible, pane: u.pane, styles: u.styles }] : [];
      }),
    [uses, scriptFiles],
  );
  const onIndicatorError = useCallback(
    (id: string, e: IndicatorError | null) => {
      if (e) setNotice(`${scriptFiles[id]?.name ?? "An indicator"}: ${e.line ? `Line ${e.line}: ${e.message}` : e.message}`);
    },
    [scriptFiles],
  );
  // The legend's buttons.
  const toggleIndicator = useCallback(
    (id: string) => setUses((list) => list.map((u) => (u.scriptId === id ? { ...u, visible: !u.visible } : u))),
    [setUses],
  );
  const removeIndicator = useCallback((id: string) => setUses((list) => list.filter((u) => u.scriptId !== id)), [setUses]);
  const styleIndicator = useCallback(
    (id: string, plotId: string, patch: PlotStyle) =>
      setUses((list) =>
        list.map((u) => (u.scriptId === id ? { ...u, styles: { ...u.styles, [plotId]: { ...u.styles?.[plotId], ...patch } } } : u)),
      ),
    [setUses],
  );
  /** Menu "Add CVD": the one CVD script (made the first time) goes on the chart in view, or is shown if it was hidden. */
  const addCvd = async () => {
    let file: ScriptFile;
    try {
      file = await ensureScript(engine, CVD_TEMPLATE, CVD_SCRIPT_ID);
    } catch (e) {
      return setNotice((e as Error).message);
    }
    setScriptFiles((m) => ({ ...m, [file.id]: file }));
    setUses((list) =>
      list.some((u) => u.scriptId === file.id)
        ? list.map((u) => (u.scriptId === file.id ? { ...u, visible: true } : u))
        : [...list, { scriptId: file.id, inputs: {}, visible: true }],
    );
  };
  /** The script editor opens this script ({ } in the legend). A new object each time, so a second click opens it again. */
  const [scriptRequest, setScriptRequest] = useState<{ id: string } | null>(null);

  /** Whose drawings the reducer holds: the pair's file ("BTCUSDT") or an idea ("idea:<id>"). */
  const workspace = activeIdea ? `idea:${activeIdea.id}` : pair.symbol;

  useEffect(() => {
    engine.listPairs().then(
      (list) => {
        setPairs(list);
        // Refresh the remembered pair (it may predate full names or have a new tick size).
        setPair((p) => list.find((x) => x.symbol === p.symbol) ?? p);
      },
      () => setNotice("Could not load the pair list. Search works after a reload."),
    );
  }, []);

  // Each symbol has its own drawings file. `loaded` is the list as it came from
  // disk: saving only starts once the user changes it, so a file that failed to
  // load is never overwritten with an empty list.
  const loaded = useRef<Drawing[] | null>(null);
  const [unsaved, setUnsaved] = useState(false);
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
    engine.loadDrawings(workspace).then(
      (drawings) => {
        if (!current) return;
        loaded.current = drawings;
        dispatch({ type: "load", symbol: workspace, drawings });
      },
      (e: Error) => {
        if (!current) return;
        dispatch({ type: "load", symbol: workspace, drawings: [] });
        setUnsaved(true);
        setNotice(`${e.message.replace(/\.$/, "")}. Changes to this pair are not saved until you import a good file.`);
      },
    );
    return () => {
      current = false;
    };
  }, [workspace]);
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

  // Keyboard shortcuts. The full list is in the status bar.
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "k") {
        e.preventDefault();
        searchInput.current?.focus();
        return;
      }
      if (isTyping(e.target) || e.ctrlKey || e.metaKey || e.altKey) return;
      if (e.key === "Escape" && (menu || about || positionDialog || settingsDialog)) {
        setMenu(false);
        setAbout(false);
        // Position size opened from Settings goes back to Settings.
        if (positionDialog) setPositionDialog(false);
        else setSettingsDialog(false);
        return;
      }
      if (positionDialog || settingsDialog) return;
      // E: the script editor. A panel, not a dialog: drawing keys keep working, Esc stays "cancel".
      if (e.key.toLowerCase() === "e" && !toolsRef.current.editing) {
        if (layoutRef.current) toggleScripts(layoutRef.current);
        return;
      }
      // Shift+T: the trade tape (plain T stays the trendline).
      if (e.key === "T" && e.shiftKey && !toolsRef.current.editing) {
        if (layoutRef.current) toggleTape(layoutRef.current);
        return;
      }
      if (e.key.toLowerCase() === "c" && !toolsRef.current.editing) {
        view.current.pickChartType(nextChartType(view.current.viewChartType));
        return;
      }
      const profile = PROFILE_KEYS[e.key.toLowerCase()];
      if (profile && !toolsRef.current.editing) {
        toggleProfile(profile);
        return;
      }
      if (e.key === "/") {
        e.preventDefault();
        searchInput.current?.focus();
        return;
      }
      // In the properties window, numbers pick a colour instead of a timeframe.
      const tf = TIMEFRAMES[Number(e.key) - 1];
      if (tf && /^[1-7]$/.test(e.key) && !toolsRef.current.editing) {
        view.current.pickTimeframe(tf.id);
        return;
      }
      dispatch({ type: "key", key: e.key });
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [menu, about, positionDialog, settingsDialog]);

  useEffect(() => {
    if (!notice) return;
    const t = setTimeout(() => setNotice(null), 4000);
    return () => clearTimeout(t);
  }, [notice]);

  const onStatus = useCallback((s: FeedStatus | "error") => setStatus(s), []);

  const onImport = async (file: File) => {
    const result = parseDrawingsFile(await file.text());
    if (!result.ok) return setNotice(result.error);
    const { symbol, drawings } = result.file;
    try {
      await engine.saveDrawings(symbol, drawings);
    } catch {
      return setNotice("Could not save the imported drawings.");
    }
    if (symbol === pair.symbol) {
      loaded.current = drawings;
      setUnsaved(false);
    }
    const target = pairs.find((p) => p.symbol === symbol);
    if (symbol === pair.symbol) dispatch({ type: "load", symbol, drawings });
    else if (target) setPair(target);
    const skipped = result.skipped ? `, ${result.skipped} broken ones skipped` : "";
    setNotice(`Imported ${drawings.length} drawings for ${symbol}${skipped}.`);
  };

  // ---- Trade idea actions.
  const saveAsIdea = async () => {
    // The new idea copies everything on screen: drawings and indicators (with their settings).
    const idea = newIdea(viewPair.symbol, viewTimeframe, viewChartType, tools.drawings, Date.now(), makeIdeaId(), uses);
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
    const taken = ideaList.ideas.map((i) => i.id).concat(ideaList.broken.map((b) => b.id));
    const idea = ideaForImport(parsed, taken, makeIdeaId);
    try {
      await engine.saveIdea(idea);
    } catch {
      return setNotice("Could not save the imported idea.");
    }
    await refreshIdeas();
    setNotice(`Imported "${idea.title}"${skipped ? `, ${skipped} broken parts skipped` : ""}.`);
  };

  // ---- Panels.
  const showIdeas = () => {
    refreshIdeas();
    if (layout) openIdeasPanel(layout);
  };
  const showScripts = () => layout && !isShowing(layout, "scripts") && toggleScripts(layout);
  const onLayoutChange = useCallback((m: Model) => setSettings((s) => ({ ...s, layout: saveLayout(m) })), []);
  const resetLayout = () => {
    setLayout(modelFrom(null, workspaceSize()));
    setSettings((s) => ({ ...s, layout: null }));
  };

  const count = tools.drawings.length;
  /** The tape's buys and sells use the chart's rising and falling colours. */
  const tapeColors = useMemo(() => chartColors(theme, settings.look), [theme, settings.look]);

  return (
    <div className="app has-idea-tabs">
      <header className="topbar">
        <div className="mark" title="teaktree terminal">
          <TeaktreeMark size={20} />
        </div>
        <h1 className="page-title">Terminal</h1>
        <SymbolSearch pairs={pairs} current={viewPair} onPick={pickPair} inputRef={searchInput} />
        <div className="timeframes" role="group" aria-label="Timeframe">
          {TIMEFRAMES.map((t, i) => (
            <button
              key={t.id}
              className={t.id === viewTimeframe ? "chip on" : "chip"}
              title={`${t.label} (${i + 1})`}
              onClick={() => pickTimeframe(t.id)}
            >
              {t.label}
            </button>
          ))}
        </div>
        <div className="timeframes" role="group" aria-label="Chart type">
          {CHART_TYPES.map((t) => (
            <button
              key={t}
              className={t === viewChartType ? "chip icon on" : "chip icon"}
              title={`${CHART_TYPE_LABEL[t]} (C cycles)`}
              aria-label={`${CHART_TYPE_LABEL[t]} chart`}
              aria-pressed={t === viewChartType}
              onClick={() => pickChartType(t)}
            >
              {CHART_TYPE_ICON[t]}
            </button>
          ))}
        </div>
        <span className="spacer" />
        <span className={`source ${status}`} title="Where these prices come from, and how fresh they are">
          <i /> {engine.name} · {STATUS_TEXT[status]}
        </span>
        <button className="chip icon" aria-label="Settings" title="Settings: chart colours, mode, position size" onClick={() => setSettingsDialog(true)}>
          <svg viewBox="0 0 16 16" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="1.4" aria-hidden="true">
            <path d="M8 10.2a2.2 2.2 0 100-4.4 2.2 2.2 0 000 4.4zM8 1.5v2M8 12.5v2M1.5 8h2M12.5 8h2M3.4 3.4l1.4 1.4M11.2 11.2l1.4 1.4M3.4 12.6l1.4-1.4M11.2 4.8l1.4-1.4" />
          </svg>
        </button>
        <div className="menu-wrap">
          <button className="chip icon" aria-label="Menu" aria-expanded={menu} onClick={() => setMenu((m) => !m)}>
            ⋯
          </button>
          {menu && (
            <div className="menu" role="menu" onClick={() => setMenu(false)}>
              <button role="menuitem" onClick={() => exportDrawings(pair.symbol, tools.drawings)} disabled={!count}>
                Export {pair.base}/{pair.quote} drawings
              </button>
              <button role="menuitem" onClick={() => importInput.current?.click()}>
                Import drawings…
              </button>
              <button role="menuitem" onClick={showIdeas}>
                Trade ideas
              </button>
              <button role="menuitem" onClick={showScripts}>
                Script editor (E)
              </button>
              <button
                role="menuitemcheckbox"
                aria-checked={settings.volumeProfile}
                title={VOLUME_PROFILE_NOTE}
                onClick={() => toggleProfile("volumeProfile")}
              >
                {settings.volumeProfile ? "✓ " : ""}Volume profile (B)
              </button>
              <button
                role="menuitemcheckbox"
                aria-checked={settings.marketProfile}
                title={MARKET_PROFILE_NOTE}
                onClick={() => toggleProfile("marketProfile")}
              >
                {settings.marketProfile ? "✓ " : ""}Market profile (M)
              </button>
              <button role="menuitem" onClick={addCvd}>
                Add CVD (volume delta)
              </button>
              <button role="menuitem" onClick={() => layout && toggleTape(layout)}>
                Trade tape (Shift+T)
              </button>
              <button role="menuitem" onClick={resetLayout}>
                Reset layout
              </button>
              {activeIdea && (
                <button role="menuitem" onClick={() => exportIdea(activeIdea)}>
                  Export this idea
                </button>
              )}
              <button role="menuitem" onClick={() => setPositionDialog(true)}>
                Position size settings…
              </button>
              <button role="menuitem" onClick={() => setTheme(theme === "dark" ? "light" : "dark")}>
                {theme === "dark" ? "Light" : "Dark"} mode
              </button>
              <button role="menuitem" onClick={() => setAbout(true)}>
                About and credits
              </button>
            </div>
          )}
        </div>
        <input
          ref={importInput}
          type="file"
          accept="application/json,.json"
          hidden
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) onImport(f);
            e.target.value = "";
          }}
        />
      </header>
      <IdeaTabs
        tabs={tabs.open.flatMap((id) => (openIdeas[id] ? [openIdeas[id]] : []))}
        active={activeIdea ? activeIdea.id : null}
        onSelect={(id) => setTabs((t) => ({ ...t, active: id }))}
        onClose={(id) => setTabs((t) => closeTab(t, id))}
        onNew={saveAsIdea}
        onRename={(id, title) => void updateIdea(id, { title })}
        onList={showIdeas}
      />
      <main className="workspace">
        <Toolbar
          tool={tools.tool}
          canDelete={tools.selectedId !== null}
          onTool={(tool) => dispatch({ type: "tool", tool })}
          onDelete={() => dispatch({ type: "deleteSelected" })}
        />
        {layout ? (
          <Workspace
            model={layout}
            onChange={onLayoutChange}
            panels={{
              chart: (
                <Chart
                  source={engine}
                  pair={viewPair}
                  timeframe={viewTimeframe}
                  theme={theme}
                  look={settings.look}
                  chartType={viewChartType}
                  indicators={chartIndicators}
                  runner={runner}
                  candlesRef={candlesRef}
                  onIndicatorError={onIndicatorError}
                  onCandlesLoaded={onCandlesLoaded}
                  onToggleIndicator={toggleIndicator}
                  onRemoveIndicator={removeIndicator}
                  onStyleIndicator={styleIndicator}
                  onIndicatorCode={(id) => {
                    setScriptRequest({ id });
                    if (layout && !isShowing(layout, "scripts")) toggleScripts(layout);
                  }}
                  onMoveIndicator={setUses}
                  volumeProfile={settings.volumeProfile}
                  marketProfile={settings.marketProfile}
                  risk={risk}
                  tools={tools}
                  dispatch={dispatch}
                  onStatus={onStatus}
                />
              ),
              scripts: (
                <Suspense fallback={null}>
                  <ScriptEditor
                    storage={engine}
                    run={(source, inputs) => runner.run(source, candlesRef.current.slice(), inputs)}
                    uses={uses}
                    openRequest={scriptRequest}
                    onApply={(script, inputs) => {
                      setScriptFiles((m) => ({ ...m, [script.id]: script }));
                      setUses((list) =>
                        list.some((u) => u.scriptId === script.id)
                          ? list.map((u) => (u.scriptId === script.id ? { ...u, inputs } : u))
                          : [...list, { scriptId: script.id, inputs, visible: true }],
                      );
                    }}
                    onToggleVisible={toggleIndicator}
                    onRemoveFromChart={removeIndicator}
                    onClose={() => hideScripts(layout)}
                  />
                </Suspense>
              ),
              ideas: (
                <IdeasPanel
                  ideas={ideaList.ideas}
                  broken={ideaList.broken}
                  openIds={tabs.open}
                  onOpen={openIdea}
                  onDuplicate={onDuplicate}
                  onDelete={onDelete}
                  onExport={onExport}
                  onImport={onImportIdea}
                />
              ),
              tape: (
                <TapePanel
                  source={engine}
                  pair={viewPair}
                  buy={tapeColors.up}
                  sell={tapeColors.down}
                  big={bigTrade(settings.tape, viewPair.quote)}
                  bigOnly={settings.tape.bigOnly}
                  onBig={(v) => setSettings((s) => ({ ...s, tape: { ...s.tape, big: { ...s.tape.big, [viewPair.quote]: v } } }))}
                  onBigOnly={(bigOnly) => setSettings((s) => ({ ...s, tape: { ...s.tape, bigOnly } }))}
                />
              ),
            }}
          />
        ) : (
          <div className="tt-layout" />
        )}
      </main>
      <StatusBar
        tools={tools}
        right={
          <>
            {settings.marketProfile && !marketProfileFits(viewTimeframe) && (
              <span className="profile-note">Market profile needs 1h or lower</span>
            )}
            <span className="saved">
              {count} {count === 1 ? "drawing" : "drawings"} · {unsaved ? "NOT saved" : activeIdea ? `saved in "${activeIdea.title}"` : "saved on this computer"}
            </span>
          </>
        }
      />
      {notice && <div className="notice">{notice}</div>}
      {about && <About onClose={() => setAbout(false)} />}
      {settingsDialog && !positionDialog && (
        <ChartSettings
          look={settings.look}
          theme={theme}
          onLook={(look) => setSettings((s) => ({ ...s, look }))}
          onTheme={setTheme}
          onPositionSize={() => setPositionDialog(true)}
          onClose={() => setSettingsDialog(false)}
        />
      )}
      {positionDialog && (
        <PositionSettings
          settings={risk}
          quote={viewPair.quote}
          onSave={(r) => {
            setSettings((s) => ({ ...s, ...r }));
            setPositionDialog(false);
          }}
          onClose={() => setPositionDialog(false)}
        />
      )}
    </div>
  );
}
