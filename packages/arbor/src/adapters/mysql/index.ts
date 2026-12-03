// The /mysql adapter's public API: what an app imports from `@forestfuture/arbor/mysql`, beside the core.
export { mysql } from "./adapter.ts";
export type { Pool } from "./mysql2.ts";
export {
  connect,
  Database,
  type ConnectOptions,
  type MySQLSource,
  type QueryEvent,
  type QueryListener,
} from "./database.ts";
export type { MySQLMeta } from "./driver.ts";
