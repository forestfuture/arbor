// A module the runtime builds in, loaded synchronously when it's first needed, so Workers without Node.js compatibility still build (ADR-0012).

/**
 * The runtime's module `id`, or undefined where there's none: a Worker without Node.js
 * compatibility, or `cloudflare:workers` outside a Worker.
 */
export function builtinModule<T>(id: string): T | undefined {
  const { process } = globalThis as { process?: { getBuiltinModule?(id: string): unknown } };
  return process?.getBuiltinModule?.(id) as T | undefined;
}
