import { useState } from "react";
import { TIMEFRAMES, type Timeframe } from "../data/source";
import "./ideas.css";

// The tab strip above the chart. The first tab, "Chart", is the plain per-pair
// workspace and can't be closed or renamed. The rest are open trade ideas.
// Props only: the parent owns the tabs and talks to the engine.

export interface IdeaTab {
  id: string;
  title: string;
  symbol: string;
  timeframe: Timeframe;
}

interface Props {
  tabs: IdeaTab[];
  /** null = the "Chart" tab. */
  active: string | null;
  onSelect: (id: string | null) => void;
  /** Only closes the tab; the idea stays saved. */
  onClose: (id: string) => void;
  /** "+": save what the chart shows now as a new idea. */
  onNew: () => void;
  onRename: (id: string, title: string) => void;
  /** Opens the list of all ideas. Optional so the strip works without it. */
  onList?: () => void;
}

const tfLabel = (tf: Timeframe) => TIMEFRAMES.find((t) => t.id === tf)?.label ?? tf;

export function IdeaTabs({ tabs, active, onSelect, onClose, onNew, onRename, onList }: Props) {
  const [renaming, setRenaming] = useState<string | null>(null);
  const [draft, setDraft] = useState("");

  const startRename = (t: IdeaTab) => {
    setRenaming(t.id);
    setDraft(t.title);
  };
  // Blur saves too, as in most tab strips; Escape is the only way to cancel.
  const finish = (save: boolean) => {
    if (save && renaming && draft.trim()) onRename(renaming, draft);
    setRenaming(null);
  };

  return (
    <div className="idea-tabs" role="tablist" aria-label="Chart and trade ideas">
      <div className={active === null ? "idea-tab on" : "idea-tab"}>
        <button role="tab" aria-selected={active === null} className="idea-tab-label" onClick={() => onSelect(null)}>
          Chart
        </button>
      </div>
      {tabs.map((t) => (
        <div
          key={t.id}
          className={t.id === active ? "idea-tab on" : "idea-tab"}
          // Middle click closes, as in a browser.
          onAuxClick={(e) => e.button === 1 && onClose(t.id)}
        >
          {renaming === t.id ? (
            <input
              className="idea-tab-rename"
              aria-label="Idea name"
              value={draft}
              maxLength={80}
              autoFocus
              onFocus={(e) => e.target.select()}
              onChange={(e) => setDraft(e.target.value)}
              onBlur={() => finish(true)}
              onKeyDown={(e) => {
                if (e.key === "Enter") finish(true);
                else if (e.key === "Escape") finish(false);
                else return;
                e.preventDefault();
                e.stopPropagation();
              }}
            />
          ) : (
            <button
              role="tab"
              aria-selected={t.id === active}
              className="idea-tab-label"
              title={`${t.title} · ${t.symbol} ${tfLabel(t.timeframe)} (double-click to rename)`}
              onClick={() => onSelect(t.id)}
              onDoubleClick={() => startRename(t)}
            >
              <span className="idea-tab-title">{t.title}</span>
              <span className="idea-tab-pair">{tfLabel(t.timeframe)}</span>
            </button>
          )}
          <button className="idea-tab-close" aria-label={`Close ${t.title} (stays saved)`} title="Close (stays saved)" onClick={() => onClose(t.id)}>
            ×
          </button>
        </div>
      ))}
      <button className="idea-tab-add" aria-label="Save this chart as a new idea" title="Save this chart as a new idea" onClick={onNew}>
        +
      </button>
      <span className="spacer" />
      {onList && (
        <button className="idea-tab-add idea-tab-list" title="All trade ideas" onClick={onList}>
          Ideas
        </button>
      )}
    </div>
  );
}
