// The engine as it runs in the desktop app: Binance over the internet as in
// the browser, but drawings, settings, ideas and scripts are files in the OS
// app-data folder, kept by the Rust side (src-tauri/src/files.rs).
//
// Every file is read once at start into a mirror with the same shape as
// localStorage, so the desktop app runs exactly the same store code (and the
// same file-format rules) as the browser. Each change is written through to
// disk in order; an engine save or delete resolves only when its write has
// reached the disk, and rejects if it failed.

import type { MarketSource } from "../data/source";
import type { IdeaStorage } from "../ideas/store";
import type { Engine } from "./engine";
import { createWebEngine } from "./web";

/** The Rust commands, as plain functions so tests can pass fakes. */
export interface FileCommands {
  readAll(): Promise<[string, string][]>;
  write(key: string, text: string): Promise<void>;
  remove(key: string): Promise<void>;
}

export interface FileMirror extends IdeaStorage {
  /** Waits for every change made so far to reach the disk; rejects with the first that failed since the last flush. */
  flush(): Promise<void>;
}

export async function createFileMirror(cmds: FileCommands): Promise<FileMirror> {
  const files = new Map(await cmds.readAll());
  let queue: Promise<void> = Promise.resolve();
  let failure: unknown = null;

  const enqueue = (op: () => Promise<void>) => {
    queue = queue.then(op).catch((e) => {
      failure ??= e;
    });
  };

  return {
    get length() {
      return files.size;
    },
    key: (i) => [...files.keys()][i] ?? null,
    getItem: (k) => files.get(k) ?? null,
    setItem: (k, v) => {
      files.set(k, v);
      enqueue(() => cmds.write(k, v));
    },
    removeItem: (k) => {
      files.delete(k);
      enqueue(() => cmds.remove(k));
    },
    async flush() {
      await queue;
      if (failure !== null) {
        const e = failure;
        failure = null;
        throw e instanceof Error ? e : new Error(String(e));
      }
    },
  };
}

const WRITES = ["saveDrawings", "saveSettings", "saveIdea", "deleteIdea", "saveScript", "deleteScript"] as const;

export async function createDesktopEngine(source: MarketSource, cmds: FileCommands): Promise<Engine> {
  const mirror = await createFileMirror(cmds);
  const engine = createWebEngine(source, mirror);
  const out: Engine = { ...engine };
  for (const name of WRITES) {
    const write = engine[name] as (...args: never[]) => Promise<void>;
    (out[name] as (...args: never[]) => Promise<void>) = async (...args) => {
      await write(...args);
      await mirror.flush();
    };
  }
  return out;
}

/** True inside the desktop app's window. */
export const isDesktop = () => typeof window !== "undefined" && "__TAURI_INTERNALS__" in window;

/** The real Rust commands. Imported only in the desktop app. */
export async function tauriFileCommands(): Promise<FileCommands> {
  const { invoke } = await import("@tauri-apps/api/core");
  return {
    readAll: () => invoke<[string, string][]>("storage_read_all"),
    write: (key, text) => invoke<void>("storage_write", { key, text }),
    remove: (key) => invoke<void>("storage_remove", { key }),
  };
}
