// The /mysql adapter's driver, which an app installs itself as an optional peer dependency: mysql2, loaded when a command first reaches a server; or what to install.
import { createRequire } from "node:module";
import type * as Mysql2 from "mysql2/promise";

/** Whether Node's error is for mysql2 itself missing, from `require` or `import`. */
function isMissing(error: unknown): boolean {
  const { code, message } = error as { code?: unknown; message?: unknown };
  const notFound = code === "MODULE_NOT_FOUND" || code === "ERR_MODULE_NOT_FOUND";
  return notFound && /'mysql2(\/promise)?'/.test(String(message));
}

/**
 * mysql2's promise API, as the library's install has it (the app's own), loaded with `require` so a
 * sync caller can use it; or what to install. A mysql2 that fails for any other reason throws.
 */
export function mysql2Driver(
  load: (id: string) => unknown = createRequire(import.meta.url),
): typeof Mysql2 | string {
  try {
    return load("mysql2/promise") as typeof Mysql2;
  } catch (error) {
    if (!isMissing(error)) throw error;
    return "The MySQL adapter needs mysql2, which isn't installed here: run `npm install mysql2`";
  }
}
