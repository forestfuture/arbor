// The /sqlite adapter's public API: what an app imports from `@forestfuture/arbor/sqlite`, beside the core.
export { sqlite } from "./adapter.ts";
export {
  connect,
  Database,
  type ConnectOptions,
  type QueryEvent,
  type QueryListener,
  type SqliteSource,
} from "./database.ts";
export type { BetterSqlite3Database } from "./better-sqlite3.ts";
export type { SqliteMeta } from "./driver.ts";
export type { SqliteDriverName, SqliteHandle, SqliteStatement } from "./handle.ts";
