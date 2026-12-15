import type { ReactNode } from "react";
import type { Tool } from "../drawings/tools";

const icon = (d: string) => (
  <svg viewBox="0 0 20 20" width="18" height="18" fill="none" stroke="currentColor" strokeWidth="1.5" strokeLinecap="square">
    <path d={d} />
  </svg>
);

export const TOOLS: { tool: Tool; label: string; key: string; svg: ReactNode }[] = [
  { tool: "select", label: "Select", key: "V", svg: icon("M5 3l10 6-4.5 1.2L8.5 15z") },
  { tool: "trendline", label: "Trendline", key: "T", svg: icon("M3 16L17 4") },
  { tool: "horizontal", label: "Horizontal line", key: "H", svg: icon("M2 10h16") },
  { tool: "rectangle", label: "Rectangle", key: "R", svg: icon("M4 5h12v10H4z") },
  { tool: "long", label: "Long position", key: "L", svg: icon("M4 3h12v6H4zM4 11h12v6H4zM2 11h16") },
  { tool: "short", label: "Short position", key: "S", svg: icon("M4 3h12v6H4zM4 11h12v6H4zM2 9h16") },
  { tool: "text", label: "Text note", key: "N", svg: icon("M3 3h14v11H9l-4 3v-3H3zM7 7h6M10 7v5") },
];

interface Props {
  tool: Tool;
  canDelete: boolean;
  onTool: (t: Tool) => void;
  onDelete: () => void;
}

/** The left rail. Each button shows its shortcut letter in the corner. */
export function Toolbar({ tool, canDelete, onTool, onDelete }: Props) {
  return (
    <nav className="rail" aria-label="Drawing tools">
      {TOOLS.map((t) => (
        <button
          key={t.tool}
          className={tool === t.tool ? "on" : ""}
          title={`${t.label} (${t.key})`}
          aria-label={`${t.label}, shortcut ${t.key}`}
          aria-pressed={tool === t.tool}
          onClick={() => onTool(t.tool)}
        >
          {t.svg}
          <span className="key">{t.key}</span>
        </button>
      ))}
      <span className="sep" />
      <button
        title="Delete selected (Del)"
        aria-label="Delete selected drawing, shortcut Delete"
        disabled={!canDelete}
        onClick={onDelete}
      >
        {icon("M4 6h12M8 6V4h4v2M6 6l1 10h6l1-10")}
        <span className="key">Del</span>
      </button>
    </nav>
  );
}
