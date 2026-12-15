// The sandbox for places without a Web Worker (Node: the tests). QuickJS's
// WebAssembly file is read from node_modules directly.

import variant from "@jitl/quickjs-wasmfile-release-sync";
import { loadSandbox, type Sandbox } from "./sandbox";

export function loadNodeSandbox(): Promise<Sandbox> {
  return loadSandbox(variant);
}
