// The PostgreSQL adapter's driver, which an app installs itself as an optional peer dependency (#301): `pg`, loaded when a command first reaches a server; or what to install.
import { createRequire } from "node:module";
import type PgModule from "pg";

/** Whether Node's error is for the package `name` itself missing, from `require` or `import`. */
function isMissing(error: unknown, name: string): boolean {
  const { code, message } = error as { code?: unknown; message?: unknown };
  const notFound = code === "MODULE_NOT_FOUND" || code === "ERR_MODULE_NOT_FOUND";
  return notFound && String(message).includes(`'${name}'`);
}

/**
 * `pg`, as the library's install has it (the app's own), loaded with `require` so a sync caller can
 * use it; or what to install. A `pg` that fails for any other reason throws.
 */
export function pgDriver(
  load: (id: string) => unknown = createRequire(import.meta.url),
): typeof PgModule | string {
  try {
    return load("pg") as typeof PgModule;
  } catch (error) {
    if (!isMissing(error, "pg")) throw error;
    return "The PostgreSQL adapter needs pg, which isn't installed here: run `npm install pg`";
  }
}
