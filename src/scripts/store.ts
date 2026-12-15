// Where scripts live. The prototype keeps one storage key per script
// (`teaktree.script.<id>`) and finds them by scanning keys, like the trade
// ideas store; there is no index key, so a list can never disagree with the
// files. The Rust engine does the same with one JSON file per script in the
// app-data folder (`<app-data>/scripts/<id>.json`): list = read every *.json
// there, parse each with the same rules, skip and report the broken ones.
// Calls are async because the engine's are.

import type { ScriptFile } from "../indicators/contract";
import type { KeyValue } from "../drawings/store";
import {
  type ScriptParseResult,
  type ScriptSummary,
  isScriptId,
  newScriptId,
  parseScriptFile,
  scriptFileJson,
} from "./model";

/** Listing walks the keys, which localStorage offers as length + key(i). Same shape as the ideas store's. */
export type ListableStorage = KeyValue & Pick<Storage, "key" | "length">;

/** A file the list could not read. Reported, never fatal, never deleted or overwritten. */
export interface BrokenScript {
  id: string;
  error: string;
}

export interface ScriptList {
  /** Newest change first. */
  scripts: ScriptSummary[];
  /** Files skipped because they could not be read; the screen tells the user. */
  broken: BrokenScript[];
}

export interface ScriptStore {
  list(): Promise<ScriptList>;
  /** The script, or null when there is no such file. Throws if the file can't be read. */
  load(id: string): Promise<ScriptFile | null>;
  /** Creates or replaces the script with this id. Throws for a script that could not be read back. */
  save(script: ScriptFile): Promise<void>;
  /** Removes the script. Removing one that doesn't exist is not an error. */
  remove(id: string): Promise<void>;
}

/**
 * The four engine commands the script editor needs, under the names the
 * engine uses. Once the Engine interface has them, the editor can be given
 * the engine itself.
 */
export interface ScriptStorage {
  listScripts(): Promise<ScriptList>;
  loadScript(id: string): Promise<ScriptFile | null>;
  saveScript(script: ScriptFile): Promise<void>;
  deleteScript(id: string): Promise<void>;
}

export const SCRIPT_PREFIX = "teaktree.script.";
const fileKey = (id: string) => SCRIPT_PREFIX + id;

function checkId(id: string) {
  if (!isScriptId(id)) throw new Error("Not a valid script id.");
}

export function createScriptStore(storage: ListableStorage): ScriptStore {
  /** null = no such file. The file's key decides its id, as a file name does on disk. */
  const read = (id: string): ScriptParseResult | null => {
    const raw = storage.getItem(fileKey(id));
    if (raw === null) return null;
    const result = parseScriptFile(raw);
    return result.ok ? { ok: true, script: { ...result.script, id } } : result;
  };

  return {
    async list() {
      const ids: string[] = [];
      for (let i = 0; i < storage.length; i++) {
        const k = storage.key(i);
        if (k?.startsWith(SCRIPT_PREFIX)) ids.push(k.slice(SCRIPT_PREFIX.length));
      }
      const scripts: ScriptSummary[] = [];
      const broken: BrokenScript[] = [];
      for (const id of ids) {
        const r = isScriptId(id) ? read(id) : { ok: false as const, error: "The file name is not a valid script id." };
        if (r === null) continue;
        if (r.ok) scripts.push({ id, name: r.script.name, updatedAt: r.script.updatedAt });
        else broken.push({ id, error: r.error });
      }
      scripts.sort((a, b) => b.updatedAt - a.updatedAt || a.name.localeCompare(b.name));
      broken.sort((a, b) => a.id.localeCompare(b.id));
      return { scripts, broken };
    },
    async load(id) {
      checkId(id);
      const r = read(id);
      if (r === null) return null;
      if (!r.ok) throw new Error(`The script file ${id} could not be read: ${r.error}`);
      return r.script;
    },
    async save(script) {
      checkId(script.id);
      const json = scriptFileJson(script);
      // Saving goes through the same check as loading, so nothing unreadable is ever written.
      const check = parseScriptFile(json);
      if (!check.ok) throw new Error(`The script was not saved: ${check.error}`);
      storage.setItem(fileKey(script.id), json);
    },
    async remove(id) {
      checkId(id);
      storage.removeItem(fileKey(id));
    },
  };
}

/**
 * Reads an imported script file. An import is always a new copy: it gets a
 * fresh id and today's dates, so it never replaces a script already saved.
 */
export function importScript(json: string, now = Date.now(), id = newScriptId()): ScriptParseResult {
  const r = parseScriptFile(json);
  if (!r.ok) return r;
  return { ok: true, script: { ...r.script, id, createdAt: now, updatedAt: now } };
}

/** A safe file name from the script's name. */
export function scriptFileName(name: string): string {
  const slug = name
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, "-")
    .replace(/^-+|-+$/g, "")
    .slice(0, 60);
  return `${slug || "script"}.teaktree-script.json`;
}

/** Downloads the script as a file the user can keep or share. */
export function exportScript(script: ScriptFile) {
  const url = URL.createObjectURL(new Blob([scriptFileJson(script, true)], { type: "application/json" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = scriptFileName(script.name);
  a.click();
  URL.revokeObjectURL(url);
}
