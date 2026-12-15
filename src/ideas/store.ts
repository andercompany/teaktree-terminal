// Where trade ideas live. The prototype keeps one storage key per idea
// (`teaktree.idea.<id>`) and finds them by scanning keys; there is no index
// key, so an index can never disagree with the files. The Rust engine will
// do the same with one JSON file per idea in the app-data folder
// (`<app-data>/ideas/<id>.json`): list = read every *.json in that folder,
// parse each with the same rules, skip and report the broken ones.

import type { Timeframe } from "../data/source";
import type { KeyValue } from "../drawings/store";
import { isIdeaId, parseIdeaFile, toIdeaFile, type TradeIdea } from "./model";

/** Listing needs to walk the keys, which localStorage offers as length + key(i). */
export type IdeaStorage = KeyValue & Pick<Storage, "key" | "length">;

/** What the ideas list shows; the full idea is loaded only when opened. */
export interface IdeaSummary {
  id: string;
  title: string;
  symbol: string;
  timeframe: Timeframe;
  updatedAt: number;
}

/** A file that could not be read. It is left untouched on disk, never deleted or overwritten by listing. */
export interface BrokenIdea {
  id: string;
  error: string;
}

export interface IdeaList {
  /** Newest change first. */
  ideas: IdeaSummary[];
  /** Files skipped because they could not be read; the screen tells the user. */
  broken: BrokenIdea[];
}

export interface IdeaStore {
  list(): Promise<IdeaList>;
  /** The idea, or null when there is no such file. Throws if the file is unreadable. */
  load(id: string): Promise<TradeIdea | null>;
  /** Writes the whole idea. Throws for an id that is not a safe file name. */
  save(idea: TradeIdea): Promise<void>;
  /** Removing an idea that does not exist is not an error. */
  remove(id: string): Promise<void>;
}

export const IDEA_PREFIX = "teaktree.idea.";
const key = (id: string) => IDEA_PREFIX + id;

function checkId(id: string) {
  if (!isIdeaId(id)) throw new Error(`"${id}" is not a valid idea id.`);
}

/** Newest first; equal times by title then id, so the order never jumps between reloads. */
export const byNewest = (a: IdeaSummary, b: IdeaSummary) =>
  b.updatedAt - a.updatedAt || a.title.localeCompare(b.title) || a.id.localeCompare(b.id);

export function createIdeaStore(storage: IdeaStorage): IdeaStore {
  // The key is the truth for the id (like a file name on disk): an idea
  // whose inside id differs is read under its key's id.
  const read = (id: string) => {
    const raw = storage.getItem(key(id));
    if (raw === null) return null;
    const result = parseIdeaFile(raw);
    return result.ok ? { ...result, idea: { ...result.idea, id } } : result;
  };

  return {
    async list() {
      const ids: string[] = [];
      for (let i = 0; i < storage.length; i++) {
        const k = storage.key(i);
        if (k?.startsWith(IDEA_PREFIX)) ids.push(k.slice(IDEA_PREFIX.length));
      }
      const ideas: IdeaSummary[] = [];
      const broken: BrokenIdea[] = [];
      for (const id of ids) {
        const r = isIdeaId(id) ? read(id) : { ok: false as const, error: "The file name is not a valid idea id." };
        if (r === null) continue;
        if (!r.ok) broken.push({ id, error: r.error });
        else {
          const { title, symbol, timeframe, updatedAt } = r.idea;
          ideas.push({ id, title, symbol, timeframe, updatedAt });
        }
      }
      broken.sort((a, b) => a.id.localeCompare(b.id));
      return { ideas: ideas.sort(byNewest), broken };
    },
    async load(id) {
      checkId(id);
      const r = read(id);
      if (r === null) return null;
      if (!r.ok) throw new Error(`The trade idea file ${id} could not be read: ${r.error}`);
      return r.idea;
    },
    async save(idea) {
      checkId(idea.id);
      storage.setItem(key(idea.id), JSON.stringify(toIdeaFile(idea)));
    },
    async remove(id) {
      checkId(id);
      storage.removeItem(key(id));
    },
  };
}

/** A file name from the title: letters, digits and dashes only. */
export const ideaFileName = (idea: TradeIdea) =>
  `${idea.title.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || idea.id}.idea.json`;

/** Downloads one idea as a file the user can keep or move to another computer. */
export function exportIdea(idea: TradeIdea) {
  const json = JSON.stringify(toIdeaFile(idea), null, 2);
  const url = URL.createObjectURL(new Blob([json], { type: "application/json" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = ideaFileName(idea);
  a.click();
  URL.revokeObjectURL(url);
}
