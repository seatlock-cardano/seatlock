import { Buffer } from "buffer";

// Node globals that Mesh expects. Imported before anything else.
const scope = globalThis as Record<string, unknown>;
scope.Buffer ??= Buffer;
scope.process ??= {
  env: {},
  version: "",
  nextTick: (run: (...args: unknown[]) => void, ...args: unknown[]) =>
    queueMicrotask(() => run(...args)),
};
