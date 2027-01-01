// Making an AsyncLocalStorage, from Node's, loaded when it's first needed so Workers without Node.js compatibility still build (ADR-0012): `withDatabase`'s and `noTouching`'s (#496).
import { builtinModule } from "./builtin-module.ts";

/** An AsyncLocalStorage: what code run inside `run` (and everything it awaits) reads. */
export interface Storage<T> {
  getStore(): T | undefined;
  run<R>(store: T, fn: () => R): R;
}

/** A new AsyncLocalStorage, or `undefined` without Node.js compatibility. */
export function newAsyncStorage<T>(): Storage<T> | undefined {
  const hooks = builtinModule<{ AsyncLocalStorage: new () => Storage<T> }>("node:async_hooks");
  return hooks === undefined ? undefined : new hooks.AsyncLocalStorage();
}
