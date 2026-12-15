// The indicator runner's worker: hosts the QuickJS sandbox off the screen's
// thread, so a running script never freezes the app. User scripts never run
// in this worker's own JavaScript: only inside QuickJS (see sandbox.ts).

import variant from "@jitl/quickjs-wasmfile-release-sync";
import wasmLocation from "@jitl/quickjs-wasmfile-release-sync/wasm?url";
import { newVariant } from "quickjs-emscripten-core";
import type { InputValue, RunLimits, RunResult } from "./contract";
import { loadSandbox, type Sandbox } from "./sandbox";

export interface RunRequest {
  id: number;
  source: string;
  packed: Float64Array;
  inputs: Record<string, InputValue>;
  limits: RunLimits;
}

export type WorkerMessage =
  | { type: "ready" }
  | { type: "failed"; message: string }
  | { type: "result"; id: number; result: RunResult };

const post = (m: WorkerMessage) => self.postMessage(m);

let sandbox: Sandbox | null = null;

loadSandbox(newVariant(variant, { wasmLocation }))
  .then((s) => {
    sandbox = s;
    post({ type: "ready" });
  })
  .catch((e: unknown) => post({ type: "failed", message: e instanceof Error ? e.message : String(e) }));

self.onmessage = async (ev: MessageEvent<RunRequest>) => {
  const { id, source, packed, inputs, limits } = ev.data;
  const result: RunResult = sandbox
    ? await sandbox.run(source, packed, inputs, limits)
    : { ok: false, error: { kind: "runtime", message: "The script sandbox isn't loaded yet." } };
  post({ type: "result", id, result });
};
