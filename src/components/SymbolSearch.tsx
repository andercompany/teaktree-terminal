import { useMemo, useState, type RefObject } from "react";
import type { Pair } from "../data/source";
import { Kbd } from "./Kbd";

// Most-traded quote currencies first, so "btc" shows BTC/USDT before BTC/TRY.
const QUOTE_RANK = ["USDT", "USDC", "FDUSD", "BTC", "ETH", "BNB", "EUR"];
const quoteRank = (q: string) => {
  const i = QUOTE_RANK.indexOf(q);
  return i === -1 ? QUOTE_RANK.length : i;
};

/** Finds pairs by code ("btc", "btc/usdt") or by full name ("bitcoin"). */
export function searchPairs(pairs: Pair[], query: string, limit = 50): Pair[] {
  const code = query.trim().toUpperCase().replace(/[\s/-]/g, "");
  const words = query.trim().toLowerCase();
  if (!code) return [];
  const score = (p: Pair) => {
    const name = p.name.toLowerCase();
    if (p.symbol === code) return 0;
    if (p.base === code) return 1;
    if (name === words) return 1;
    if (p.symbol.startsWith(code)) return 2;
    if (name.startsWith(words)) return 3;
    if (p.symbol.includes(code)) return 4;
    if (name.includes(words)) return 5;
    return -1;
  };
  return pairs
    .map((p) => ({ p, s: score(p) }))
    .filter((x) => x.s >= 0)
    .sort((a, b) => a.s - b.s || quoteRank(a.p.quote) - quoteRank(b.p.quote) || a.p.symbol.localeCompare(b.p.symbol))
    .slice(0, limit)
    .map((x) => x.p);
}

interface Props {
  pairs: Pair[];
  current: Pair;
  onPick: (p: Pair) => void;
  inputRef: RefObject<HTMLInputElement | null>;
}

export function SymbolSearch({ pairs, current, onPick, inputRef }: Props) {
  const [query, setQuery] = useState("");
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);
  const results = useMemo(() => searchPairs(pairs, query), [pairs, query]);

  const close = () => {
    setQuery("");
    setOpen(false);
    inputRef.current?.blur();
  };
  const pick = (p: Pair) => {
    onPick(p);
    close();
  };

  return (
    <div className={`search ${open ? "open" : ""}`}>
      {!open && (
        <span className="current" aria-hidden>
          <b>
            {current.base}/{current.quote}
          </b>
          {current.name && <span>{current.name}</span>}
        </span>
      )}
      <input
        ref={inputRef}
        value={query}
        placeholder={open ? "Search pair or name" : ""}
        aria-label={`Search pairs. Current: ${current.base}/${current.quote} ${current.name}`}
        spellCheck={false}
        autoComplete="off"
        onFocus={() => setOpen(true)}
        onBlur={() => setTimeout(close, 120)}
        onChange={(e) => {
          setQuery(e.target.value);
          setActive(0);
        }}
        onKeyDown={(e) => {
          if (e.key === "ArrowDown") setActive((a) => Math.min(a + 1, results.length - 1));
          else if (e.key === "ArrowUp") setActive((a) => Math.max(a - 1, 0));
          else if (e.key === "Enter" && results[active]) pick(results[active]);
          else if (e.key === "Escape") close();
          else return;
          e.preventDefault();
        }}
      />
      {!open && <Kbd>/</Kbd>}
      {open && query && (
        <ul className="results" role="listbox">
          {results.length === 0 && <li className="empty">{pairs.length ? "No pair found" : "Loading pairs…"}</li>}
          {results.map((p, i) => (
            <li
              key={p.symbol}
              role="option"
              aria-selected={i === active}
              className={i === active ? "active" : ""}
              onMouseDown={(e) => {
                e.preventDefault();
                pick(p);
              }}
              onMouseEnter={() => setActive(i)}
            >
              <span className="code">
                {p.base}
                <span className="quote">/{p.quote}</span>
              </span>
              <span className="name">{p.name}</span>
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
