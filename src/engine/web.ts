// The engine as it runs in a browser tab: Binance over the internet, drawings
// in browser storage. Replaced by the Rust engine in the desktop app.

import type { MarketSource } from "../data/source";
import { createStorageDrawingStore } from "../drawings/store";
import { createIdeaStore, type IdeaStorage } from "../ideas/store";
import { createScriptStore } from "../scripts/store";
import { parseSettings, settingsFile } from "../settings";
import type { Engine } from "./engine";

const SETTINGS_KEY = "teaktree.settings";

export function createWebEngine(source: MarketSource, storage: IdeaStorage): Engine {
  const store = createStorageDrawingStore(storage);
  const ideas = createIdeaStore(storage);
  const scripts = createScriptStore(storage);
  return {
    name: source.name,
    listPairs: () => source.listPairs(),
    candles: (symbol, tf, opts) => source.candles(symbol, tf, opts),
    subscribe: (symbol, tf, onCandle, onStatus) => source.subscribe(symbol, tf, onCandle, onStatus),
    recentTrades: (symbol, limit) => source.recentTrades(symbol, limit),
    subscribeTrades: (symbol, onTrades, onStatus) => source.subscribeTrades(symbol, onTrades, onStatus),
    tradesFrom: (symbol, fromId, limit) => source.tradesFrom(symbol, fromId, limit),
    firstTradeAt: (symbol, time) => source.firstTradeAt(symbol, time),
    loadDrawings: (symbol) => store.load(symbol),
    saveDrawings: (symbol, drawings) => store.save(symbol, drawings),
    loadSettings: async () => parseSettings(storage.getItem(SETTINGS_KEY)),
    saveSettings: async (settings) => storage.setItem(SETTINGS_KEY, settingsFile(settings)),
    listIdeas: () => ideas.list(),
    loadIdea: (id) => ideas.load(id),
    saveIdea: (idea) => ideas.save(idea),
    deleteIdea: (id) => ideas.remove(id),
    listScripts: () => scripts.list(),
    loadScript: (id) => scripts.load(id),
    saveScript: (script) => scripts.save(script),
    deleteScript: (id) => scripts.remove(id),
  };
}
