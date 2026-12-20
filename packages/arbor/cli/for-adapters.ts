// What an adapter's command line plugin imports from the core (`@forestfuture/arbor/cli`): the plugin's interface and the helpers its readers share; and the local database an integration reads to write a migration of its own (#749). Unstable, as `/adapter` is.
export type * from "./adapter.ts";
export type { ColumnArg, ColumnType } from "./generate/columns.ts";
export type { DecimalDigits } from "../src/decimal-values.ts";
export {
  localDatabase,
  type LocalDatabase,
  type LocalDatabaseOptions,
  type LocalTable,
} from "./generate/local-database.ts";
export { indexName, migrationPlan, type MigrationPlan } from "./generate/migration-plan.ts";
export {
  migrationSql,
  quotedName,
  type KeyKind,
  type MigrationDialect,
} from "./generate/migration-sql.ts";
export {
  migrationFiles,
  recordRefusal,
  runMigrations,
  StatementFailure,
  type MigrationFile,
  type MigrationTarget,
  type RunMode,
} from "./project/migration-runner.ts";
export { byName, byVersion, migrationNames, type Migration } from "./project/migrations.ts";
export { blanked, ownTransactions } from "./project/transaction-control.ts";
export { appliedFiles, versionsOf } from "./project/versions.ts";
export { configFileName, parseJsonc } from "./project/config-file.ts";
export { connectionString } from "./project/connection-strings.ts";
export { discardedOnClose, sandboxFolder, type SandboxFolder } from "./console/sandbox.ts";
export { attributeName, exportName, listed } from "./project/names.ts";
export { castDefault, isCastDefaultType, type CastDefaultType } from "./schema/cast-default.ts";
export { withDigits } from "./schema/decimal-digits.ts";
export { namesInList, withGeneratedEnum } from "./schema/generated-enum.ts";
export { storageOverride } from "./schema/storage-override.ts";
export {
  generatedSchema,
  type Converted,
  type Reading,
  type ReadColumn,
  type ReadTable,
} from "./schema/tables.ts";
export { sqliteMigration } from "./sqlite/migration.ts";
export { sqliteSchema, type SqliteQuery, type SqliteSchemaOptions } from "./sqlite/schema.ts";
export { pluralize } from "../src/inflections.ts";
export { underscore } from "../src/naming.ts";
