// Seam 1: the engine's command list. These are the only calls the screen makes
// for data and files. Today they run in the browser (web.ts); in the desktop app
// the same commands go to the Rust engine through Tauri, and the screen does not
// change. The contract tests in engine.test.ts describe what every engine must do.
// The Rust engine must fill every field of a Candle, buyVolume included (CVD
// is built on it).

import type { Drawing } from "../drawings/model";
import type { MarketSource } from "../data/source";
import type { Settings } from "../settings";
import type { TradeIdea } from "../ideas/model";
import type { IdeaList } from "../ideas/store";
import type { ScriptFile } from "../indicators/contract";
import type { ScriptList } from "../scripts/store";

export interface Engine extends MarketSource {
  /** The symbol's saved drawings; [] when there are none. Throws if the file is unreadable. */
  loadDrawings(symbol: string): Promise<Drawing[]>;
  /** Replaces the symbol's saved drawings. An empty list removes the file. */
  saveDrawings(symbol: string, drawings: Drawing[]): Promise<void>;
  /** App settings. Missing or broken values come back as defaults; never throws for a bad file. */
  loadSettings(): Promise<Settings>;
  saveSettings(settings: Settings): Promise<void>;

  /**
   * Every saved trade idea, newest change first, with only what the list shows
   * (id, title, symbol, timeframe, updatedAt). Files that can't be read are
   * skipped and returned in `broken` with the reason; never throws for a bad file.
   * Rust engine: read every `<app-data>/ideas/*.json` with the same rules as `parseIdeaFile`.
   */
  listIdeas(): Promise<IdeaList>;
  /** The whole idea, or null when there is none. Throws if the file is unreadable or from a newer version. */
  loadIdea(id: string): Promise<TradeIdea | null>;
  /** Writes the whole idea as one file, replacing any old one. Throws for an id that isn't a safe file name. */
  saveIdea(idea: TradeIdea): Promise<void>;
  /** Deletes the idea's file. Deleting one that doesn't exist is not an error. */
  deleteIdea(id: string): Promise<void>;

  /**
   * Every saved script, newest change first, with only what the list shows
   * (id, name, updatedAt). Files that can't be read are skipped and returned
   * in `broken` with the reason; never throws for a bad file.
   * Rust engine: read every `<app-data>/scripts/*.json` with the same rules as `parseScriptFile`.
   */
  listScripts(): Promise<ScriptList>;
  /** The whole script, or null when there is none. Throws if the file is unreadable or from a newer version. */
  loadScript(id: string): Promise<ScriptFile | null>;
  /** Writes the whole script as one file, replacing any old one. Throws for an id that isn't a safe file name. */
  saveScript(script: ScriptFile): Promise<void>;
  /** Deletes the script's file. Deleting one that doesn't exist is not an error. */
  deleteScript(id: string): Promise<void>;
}
