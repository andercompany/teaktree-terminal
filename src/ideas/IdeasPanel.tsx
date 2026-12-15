import { useRef, useState } from "react";
import { TIMEFRAMES } from "../data/source";
import { parseIdeaFile, type TradeIdea } from "./model";
import type { BrokenIdea, IdeaSummary } from "./store";
import "./ideas.css";

// The list of every saved trade idea, newest first, with what you can do to
// each. Props only: the parent does the engine calls and refreshes the list.
// It lives in a workspace panel (src/layout): the panel's tab carries the
// title and the close button.

interface Props {
  ideas: IdeaSummary[];
  /** Files that could not be read; shown so the user knows, never hidden. */
  broken: BrokenIdea[];
  /** Ideas already open as tabs, marked in the list. */
  openIds: string[];
  onOpen: (id: string) => void;
  onDuplicate: (id: string) => void;
  /** Called only after the user confirmed. */
  onDelete: (id: string) => void;
  onExport: (id: string) => void;
  /** A file that parsed; `skipped` broken drawings/indicators were left out. The parent saves it. */
  onImport: (idea: TradeIdea, skipped: number) => void;
}

const tfLabel = (tf: string) => TIMEFRAMES.find((t) => t.id === tf)?.label ?? tf;
const pad = (n: number) => String(n).padStart(2, "0");
/** Local time, year first, so the list reads the same in every country. */
const when = (ms: number) => {
  if (!ms) return "—";
  const d = new Date(ms);
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
};

export function IdeasPanel({ ideas, broken, openIds, onOpen, onDuplicate, onDelete, onExport, onImport }: Props) {
  const [confirming, setConfirming] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);

  const importFile = async (file: File) => {
    const r = parseIdeaFile(await file.text());
    if (!r.ok) return setError(`${file.name}: ${r.error}`);
    setError(null);
    onImport(r.idea, r.skipped);
  };

  return (
    <section
      className="ideas-panel"
      aria-label="Trade ideas"
      onKeyDown={(e) => {
        // Escape backs out of the delete question; the panel itself stays.
        if (e.key !== "Escape" || !confirming) return;
        e.stopPropagation();
        setConfirming(null);
      }}
    >
      <div className="ideas-body">
        {ideas.length === 0 ? (
          <p className="secondary">No ideas yet. Press + next to the Chart tab to save what the chart shows now.</p>
        ) : (
          <ul className="ideas-list">
            {ideas.map((i) => (
              <li key={i.id}>
                <button className="ideas-open" title="Open as a tab" onClick={() => onOpen(i.id)}>
                  <span className="ideas-title">
                    {i.title}
                    {openIds.includes(i.id) && <span className="ideas-badge">open</span>}
                  </span>
                  <span className="ideas-meta num">
                    {i.symbol} · {tfLabel(i.timeframe)} · {when(i.updatedAt)}
                  </span>
                </button>
                {confirming === i.id ? (
                  <span className="ideas-actions" role="group" aria-label="Confirm delete">
                    <span className="ideas-ask">Delete for good?</span>
                    <button className="chip danger" 
                      autoFocus
                      onClick={() => {
                        setConfirming(null);
                        onDelete(i.id);
                      }}
                    >
                      Delete
                    </button>
                    <button className="chip" onClick={() => setConfirming(null)}>
                      Keep
                    </button>
                  </span>
                ) : (
                  <span className="ideas-actions">
                    <button className="chip" onClick={() => onDuplicate(i.id)}>
                      Duplicate
                    </button>
                    <button className="chip" onClick={() => onExport(i.id)}>
                      Export
                    </button>
                    <button className="chip" onClick={() => setConfirming(i.id)}>
                      Delete
                    </button>
                  </span>
                )}
              </li>
            ))}
          </ul>
        )}
        {broken.length > 0 && (
          <div className="ideas-broken" role="status">
            <h3>
              {broken.length} {broken.length === 1 ? "file" : "files"} could not be read
            </h3>
            <p className="secondary">Left untouched on this computer. Your other ideas are fine.</p>
            <ul>
              {broken.map((b) => (
                <li key={b.id}>
                  <span className="num">{b.id}</span>: {b.error}
                </li>
              ))}
            </ul>
          </div>
        )}
        {error && (
          <p className="ideas-error" role="alert">
            {error}
          </p>
        )}
        <div className="dialog-actions">
          <button className="chip" onClick={() => fileInput.current?.click()}>
            Import idea…
          </button>
        </div>
        <input
          ref={fileInput}
          type="file"
          accept="application/json,.json"
          hidden
          onChange={(e) => {
            const f = e.target.files?.[0];
            if (f) importFile(f);
            e.target.value = "";
          }}
        />
      </div>
    </section>
  );
}
