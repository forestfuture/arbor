// Reads a migrated MySQL or MariaDB database's tables, their columns and indexes, from its `url`, and the migrations it has applied.
import {
  appliedFiles,
  generatedSchema,
  recordRefusal,
  type ChosenDatabase,
  type SchemaResult,
} from "@forestfuture/arbor/cli";
import { columnNames, columnsByTable, indexesByTable } from "./catalog.ts";
import { connected, isMariadb, queryOn, type Query } from "./client.ts";
import { converter, keyTypeOf } from "./conventions.ts";
import { target } from "./targets.ts";

/** The error for a table without a primary key, saying what MySQL's keys look like. */
const missingKey = (name: string) =>
  `${name}: no primary key; Arbor needs one (id CHAR(36) PRIMARY KEY, or id BIGINT AUTO_INCREMENT PRIMARY KEY)`;

/** A name in backticks, a backtick inside doubled. */
export const quoted = (name: string) => `\`${name.replaceAll("`", "``")}\``;

/**
 * The versions the runner's table records; none when there's no table yet. Or why it isn't a
 * record of versions.
 */
async function appliedVersions(query: Query, table: string): Promise<string[] | string> {
  const columns = await columnNames(query, table);
  if (columns.length === 0) return [];
  const refused = recordRefusal(table, columns);
  if (refused !== undefined) return refused;
  const rows = await query(`SELECT version FROM ${quoted(table)}`);
  return rows.map((row) => String(row["version"]));
}

/**
 * A migrated database's tables, read from its information_schema, with their indexes, and the
 * versions it has applied. Views and the migrations table are left out.
 */
export async function schemaOn(query: Query, table: string): Promise<SchemaResult> {
  const mariadb = await isMariadb(query);
  const byTable = await columnsByTable(query, mariadb);
  const indexes = await indexesByTable(query);
  const tables = [...byTable]
    .filter(([name]) => name !== table)
    .map(([name, columns]) => {
      const key = columns.find((column) => column.keyPosition === 1);
      const keyType = key === undefined ? {} : { keyType: keyTypeOf(key) };
      return { name, columns, indexes: indexes.get(name) ?? [], ...keyType };
    });
  const applied = await appliedVersions(query, table);
  if (typeof applied === "string") return { ok: false, errors: [applied] };
  return { ...generatedSchema(tables, { convert: converter(mariadb), missingKey }), applied };
}

/**
 * The tables of the database the chosen entry's `url` names, which `migrate` migrates locally,
 * and the migrations it has applied; or why they can't be read. Never its `remoteUrl`.
 */
export async function readLocalSchema(_cwd: string, chosen: ChosenDatabase): Promise<SchemaResult> {
  const reached = target(chosen, false, "arbor schema needs");
  if (typeof reached === "string") return { ok: false, errors: [reached] };
  const connection = await connected(reached.url);
  if (typeof connection === "string") {
    const hint = "start the server, or create the database, then run `arbor migrate`";
    return { ok: false, errors: [`Couldn't connect to ${reached.host}: ${connection}; ${hint}`] };
  }
  try {
    const result = await schemaOn(queryOn(connection), chosen.migrationsTable);
    const applied = appliedFiles(result.applied ?? [], chosen.migrationsDir);
    return typeof applied === "string" ? { ok: false, errors: [applied] } : { ...result, applied };
  } catch (error) {
    return { ok: false, errors: [`Couldn't read ${chosen.binding}: ${(error as Error).message}`] };
  } finally {
    await connection.end().catch(() => {});
  }
}
