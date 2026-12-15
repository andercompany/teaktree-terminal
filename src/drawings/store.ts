// Where drawings live. The prototype keeps each symbol's file in browser storage;
// the Rust engine will replace this with one JSON file per symbol in the OS
// app-data folder, using the same file format. Calls are async because the
// engine's are.

import { type Drawing, parseDrawingsFile, toDrawingsFile } from "./model";

export interface DrawingStore {
  load(symbol: string): Promise<Drawing[]>;
  save(symbol: string, drawings: Drawing[]): Promise<void>;
}

/** The part of localStorage the store uses, so tests can pass a plain map. */
export type KeyValue = Pick<Storage, "getItem" | "setItem" | "removeItem">;

const key = (symbol: string) => `teaktree.drawings.${symbol}`;

export function createStorageDrawingStore(storage: KeyValue): DrawingStore {
  return {
    async load(symbol) {
      const raw = storage.getItem(key(symbol));
      if (!raw) return [];
      const result = parseDrawingsFile(raw);
      if (!result.ok) throw new Error(`The drawings file for ${symbol} could not be read: ${result.error}`);
      return result.file.drawings;
    },
    async save(symbol, drawings) {
      if (drawings.length === 0) storage.removeItem(key(symbol));
      else storage.setItem(key(symbol), JSON.stringify(toDrawingsFile(symbol, drawings)));
    },
  };
}

/** Downloads the symbol's drawings as a file the user can keep or share. */
export function exportDrawings(symbol: string, drawings: Drawing[]) {
  const json = JSON.stringify(toDrawingsFile(symbol, drawings), null, 2);
  const url = URL.createObjectURL(new Blob([json], { type: "application/json" }));
  const a = document.createElement("a");
  a.href = url;
  a.download = `${symbol}.drawings.json`;
  a.click();
  URL.revokeObjectURL(url);
}
