// A module the runtime builds in, loaded synchronously when it's first needed, so Workers without Node.js compatibility still build (ADR-0012).

/**
 * The runtime's module `id`, or undefined where there's none: a Worker without Node.js
 * compatibility, or `cloudflare:workers` outside a Worker.
 */
export function builtinModule<T>(id: string): T | undefined {
  const { process } = globalThis as { process?: { getBuiltinModule?(id: string): unknown } };
  return process?.getBuiltinModule?.(id) as T | undefined;
}

/** The Wrangler settings that give a Worker Node.js compatibility, for the errors that need it. */
export const NODE_COMPATIBILITY =
  "a compatibility_date of 2026-08-04 or later, or the nodejs_compat flag, in your Wrangler config";
