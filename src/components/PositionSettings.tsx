import { useState } from "react";
import type { RiskSettings } from "../drawings/positions";

// Account size and risk % for the long and short tools. Set once; every
// position tool on every pair sizes itself from these.

const money = (n: number) => n.toLocaleString("en-US", { maximumFractionDigits: 2 });

interface Props {
  settings: RiskSettings;
  /** The current pair's quote currency, e.g. USDT: sizes and amounts are in it. */
  quote: string;
  onSave: (s: RiskSettings) => void;
  onClose: () => void;
}

export function PositionSettings({ settings, quote, onSave, onClose }: Props) {
  const [account, setAccount] = useState(String(settings.accountSize));
  const [risk, setRisk] = useState(String(settings.riskPct));
  const a = Number(account);
  const r = Number(risk);
  const valid = Number.isFinite(a) && a > 0 && Number.isFinite(r) && r > 0 && r <= 100;

  return (
    <div className="overlay" onMouseDown={onClose}>
      <form
        className="dialog"
        role="dialog"
        aria-labelledby="pos-title"
        onMouseDown={(e) => e.stopPropagation()}
        onSubmit={(e) => {
          e.preventDefault();
          if (valid) onSave({ accountSize: a, riskPct: r });
        }}
      >
        <div className="dialog-header">
          <h2 id="pos-title">Position size</h2>
          <button type="button" className="close" aria-label="Close" onClick={onClose}>
            ×
          </button>
        </div>
        <div className="dialog-body">
          <p className="secondary">The long and short tools size each trade so that hitting the stop loses this much.</p>
          <label className="field">
            <span>Account size ({quote})</span>
            <input className="num" inputMode="decimal" value={account} onChange={(e) => setAccount(e.target.value)} autoFocus />
          </label>
          <label className="field">
            <span>Risk per trade (%)</span>
            <input className="num" inputMode="decimal" value={risk} onChange={(e) => setRisk(e.target.value)} />
          </label>
          <p className="num secondary" aria-live="polite">
            {valid
              ? `Risk per trade = ${money(a)} × ${money(r)}% = ${money((a * r) / 100)} ${quote}`
              : "Enter an account size above 0 and a risk between 0 and 100%."}
          </p>
          <div className="dialog-actions">
            <button type="button" className="chip" onClick={onClose}>
              Cancel
            </button>
            <button type="submit" className="chip accent" disabled={!valid}>
              Save
            </button>
          </div>
        </div>
      </form>
    </div>
  );
}
