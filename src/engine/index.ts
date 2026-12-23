// The engine the app uses: in the desktop app, files on disk through the
// Rust side; in a browser tab, browser storage. Both get Binance the same way.

import { binance } from "../data/binance";
import { createDesktopEngine, isDesktop, tauriFileCommands } from "./desktop";
import type { Engine } from "./engine";
import { createWebEngine } from "./web";

export const engine: Engine = isDesktop()
  ? await createDesktopEngine(binance, await tauriFileCommands())
  : createWebEngine(binance, localStorage);
