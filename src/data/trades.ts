// recentTrades and the live stream overlap: the same trade can come from both,
// always with the same id. Merging by id shows each trade once.

import type { Trade } from "./source";

/** Both lists (each oldest first) as one, oldest first, each trade once, at most the newest `cap`. */
export function mergeTrades(kept: readonly Trade[], incoming: readonly Trade[], cap: number): Trade[] {
  let out: Trade[];
  if (incoming.length === 0 || kept.length === 0 || incoming[0].id > kept[kept.length - 1].id) {
    // The live case: everything new is newer than what is kept.
    out = kept.concat(incoming);
  } else {
    const byId = new Map<number, Trade>();
    for (const t of kept) byId.set(t.id, t);
    for (const t of incoming) byId.set(t.id, t);
    out = [...byId.values()].sort((a, b) => a.id - b.id);
  }
  return out.length > cap ? out.slice(out.length - cap) : out;
}
