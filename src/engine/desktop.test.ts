// The desktop engine against fake Rust commands: the same files as the
// browser version, written through to disk in order, and a failed write is
// an error the screen sees.

import { describe, expect, it } from "vitest";
import type { MarketSource } from "../data/source";
import { DEFAULT_STYLE, type Drawing } from "../drawings/model";
import { newIdea } from "../ideas/model";
import { createDesktopEngine, createFileMirror, type FileCommands } from "./desktop";
import { createWebEngine } from "./web";

const noMarket = {} as MarketSource;

/** A fake app-data folder behind the three Rust commands. Writes finish one tick later, like a real invoke. */
function fakeDisk(initial: [string, string][] = []) {
  const files = new Map(initial);
  const log: string[] = [];
  let failNext = false;
  const tick = () => new Promise((r) => setTimeout(r, 0));
  const cmds: FileCommands = {
    readAll: async () => [...files],
    write: async (key, text) => {
      await tick();
      if (failNext) {
        failNext = false;
        throw new Error("disk full");
      }
      log.push(`write ${key}`);
      files.set(key, text);
    },
    remove: async (key) => {
      await tick();
      log.push(`remove ${key}`);
      files.delete(key);
    },
  };
  return { files, log, cmds, failNextWrite: () => (failNext = true) };
}

const line = (id: string): Drawing => ({
  id,
  kind: "trendline",
  points: [
    { time: 1_765_000_000, price: 100 },
    { time: 1_765_003_600, price: 120 },
  ],
  style: DEFAULT_STYLE,
});

describe("desktop: file mirror", () => {
  it("starts with every file already on disk", async () => {
    const m = await createFileMirror(fakeDisk([["teaktree.settings", "{}"], ["teaktree.idea.a", "x"]]).cmds);
    expect(m.length).toBe(2);
    expect(m.getItem("teaktree.idea.a")).toBe("x");
    expect(m.key(1)).toBe("teaktree.idea.a");
    expect(m.getItem("teaktree.idea.none")).toBeNull();
  });

  it("writes changes through to disk in the order they were made", async () => {
    const disk = fakeDisk();
    const m = await createFileMirror(disk.cmds);
    m.setItem("teaktree.idea.a", "1");
    m.setItem("teaktree.idea.a", "2");
    m.removeItem("teaktree.idea.a");
    m.setItem("teaktree.idea.b", "3");
    expect(m.getItem("teaktree.idea.b")).toBe("3"); // reads see the change at once
    await m.flush();
    expect(disk.log).toEqual(["write teaktree.idea.a", "write teaktree.idea.a", "remove teaktree.idea.a", "write teaktree.idea.b"]);
    expect([...disk.files]).toEqual([["teaktree.idea.b", "3"]]);
  });

  it("a failed write is reported once by flush, and later writes still go through", async () => {
    const disk = fakeDisk();
    const m = await createFileMirror(disk.cmds);
    disk.failNextWrite();
    m.setItem("teaktree.idea.a", "1");
    m.setItem("teaktree.idea.b", "2");
    await expect(m.flush()).rejects.toThrow("disk full");
    await expect(m.flush()).resolves.toBeUndefined();
    expect(disk.files.get("teaktree.idea.b")).toBe("2");
  });
});

describe("desktop: engine", () => {
  it("writes the same keys and file text as the browser version", async () => {
    const disk = fakeDisk();
    const desktop = await createDesktopEngine(noMarket, disk.cmds);
    const web = new Map<string, string>();
    const browser = createWebEngine(noMarket, {
      get length() {
        return web.size;
      },
      key: (i) => [...web.keys()][i] ?? null,
      getItem: (k) => web.get(k) ?? null,
      setItem: (k, v) => void web.set(k, v),
      removeItem: (k) => void web.delete(k),
    });
    const idea = { ...newIdea("BTCUSDT", "1h", "candles", [line("a")], 1_765_000_000_000, "k1"), title: "Breakout" };
    for (const e of [desktop, browser]) {
      await e.saveDrawings("BTCUSDT", [line("a")]);
      await e.saveIdea(idea);
      await e.saveSettings(await e.loadSettings());
    }
    expect(disk.files).toEqual(web);
  });

  it("a save resolves only after its file is on disk", async () => {
    const disk = fakeDisk();
    const engine = await createDesktopEngine(noMarket, disk.cmds);
    await engine.saveDrawings("BTCUSDT", [line("a")]);
    expect(disk.files.has("teaktree.drawings.BTCUSDT")).toBe(true);
    await engine.saveDrawings("BTCUSDT", []);
    expect(disk.files.has("teaktree.drawings.BTCUSDT")).toBe(false);
  });

  it("a save that fails on disk is an error, not a silent loss", async () => {
    const disk = fakeDisk();
    const engine = await createDesktopEngine(noMarket, disk.cmds);
    disk.failNextWrite();
    await expect(engine.saveDrawings("BTCUSDT", [line("a")])).rejects.toThrow("disk full");
  });

  it("reads files left by an earlier run, and an unreadable one stays an error", async () => {
    const first = fakeDisk();
    await (await createDesktopEngine(noMarket, first.cmds)).saveDrawings("BTCUSDT", [line("a")]);
    first.files.set("teaktree.drawings.ETHUSDT", "{ not json");
    first.files.set("teaktree.idea.bad", "{ not json");
    const again = await createDesktopEngine(noMarket, fakeDisk([...first.files]).cmds);
    expect(await again.loadDrawings("BTCUSDT")).toEqual([line("a")]);
    await expect(again.loadDrawings("ETHUSDT")).rejects.toThrow("could not be read");
    expect((await again.listIdeas()).broken.map((b) => b.id)).toEqual(["bad"]);
  });
});
