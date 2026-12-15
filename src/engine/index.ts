// The engine the app uses. In the desktop app this will pick the Rust engine
// (Tauri); in a browser tab it uses the web engine.

import { binance } from "../data/binance";
import type { Engine } from "./engine";
import { createWebEngine } from "./web";

export const engine: Engine = createWebEngine(binance, localStorage);
