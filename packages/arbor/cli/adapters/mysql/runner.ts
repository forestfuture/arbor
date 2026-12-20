// MySQL's part in the core's migration runner: a mysql2 connection on the database, its GET_LOCK lock, each migration in START TRANSACTION … COMMIT one statement at a time, and a VARCHAR(255) version column.
import {
  blanked,
  runMigrations,
  StatementFailure,
  type MigrationFile,
  type MigrationTarget,
  type RunMode,
} from "@forestfuture/arbor/cli";
import { columnNames } from "./catalog.ts";
import { connected, queryOn, type Connection, type Query } from "./client.ts";
import { quoted } from "./schema.ts";
import { skippedEnd, statementsOf } from "./statements.ts";

/**
 * One lock per database, named for it: GET_LOCK takes a name of at most 64 characters, and a
 * database's may be 64 itself, so a long one is named by its hash.
 */
const lockName = `IF(CHAR_LENGTH(DATABASE()) <= 50, CONCAT('arbor migrate ', DATABASE()),
  CONCAT('arbor migrate ', LEFT(SHA2(DATABASE(), 256), 40)))`;

/** Takes the lock without waiting for it: why it couldn't, if it couldn't. */
async function takeLock(query: Query): Promise<string | undefined> {
  try {
    const [row] = await query(`SELECT GET_LOCK(${lockName}, 0) AS locked`);
    return Number(row?.["locked"]) === 1
      ? undefined
      : "Another migrate is running on this database; run it again once that one's done";
  } catch (error) {
    return `Couldn't take the migrations' lock: ${(error as Error).message}`;
  }
}

/** A statement that changes the schema, which MySQL commits before and after it runs. */
const schemaChange = /^(?:create|alter|drop|rename|truncate|grant|revoke)\b(?!\s+temporary\b)/i;

const isSchemaChange = (statement: string) =>
  schemaChange.test(blanked(statement, skippedEnd).trim());

/** MySQL's error for SQL it can't read, which fails before a schema change commits anything. */
const parseError = 1064;

/**
 * How many statements before the failing one stay applied: all of them once a schema change has
 * committed them, before the failing one or as it began; none when the transaction rolls them back.
 */
function keptBefore(statements: readonly string[], failed: number, error: unknown): number {
  const committed =
    statements.slice(0, failed).some(isSchemaChange) ||
    (isSchemaChange(statements[failed]!) && (error as { errno?: unknown }).errno !== parseError);
  return committed ? failed : 0;
}

/** The failure of a migration's statement, saying which one, and what stays applied. */
function failureAt(
  statements: readonly string[],
  failed: number,
  error: unknown,
): StatementFailure {
  const at = `at statement ${failed + 1} of ${statements.length}`;
  const kept = keptBefore(statements, failed, error);
  const { message } = error as Error;
  if (kept === 0) return new StatementFailure(at, message);
  const applied = kept === 1 ? "statement 1 is" : `statements 1–${kept} are`;
  return new StatementFailure(
    at,
    `${message}. MySQL commits schema changes as they run, so ${applied} applied and the migration isn't recorded. Undo them or finish the migration by hand, then run migrate again.`,
  );
}

/** The database as the runner migrates it, through `connection`, recording versions in `table`. */
function migrationTarget(connection: Connection, table: string): MigrationTarget {
  const query = queryOn(connection);
  return {
    table,
    quote: quoted,
    versionType: "VARCHAR(255) CHARACTER SET utf8mb4",
    placeholder: "?",
    query,
    // One statement at a time, so a failure names the statement it failed at.
    async exec(sql) {
      const statements = statementsOf(sql);
      for (const [index, statement] of statements.entries()) {
        await query(statement).catch((error: unknown) => {
          throw failureAt(statements, index, error);
        });
      }
    },
    columns: (name) => columnNames(query, name),
    async transaction(body) {
      try {
        await query("START TRANSACTION");
        await body();
        await query("COMMIT");
      } catch (error) {
        await query("ROLLBACK").catch(() => {});
        throw error;
      }
    },
    lock: () => takeLock(query),
  };
}

/**
 * Applies the folder's pending migrations to the database `url` names, recording them in `table`
 * and holding its lock while it does; with `mode` "mark", only records them. What it does goes to `say`; it resolves to the exit code.
 */
export async function migrateOn(
  { url, host, table, mode }: { url: string; host: string; table: string; mode: RunMode },
  files: readonly MigrationFile[],
  say: (line: string) => void,
): Promise<number> {
  const connection = await connected(url);
  if (typeof connection === "string") {
    say(`Couldn't connect to ${host}: ${connection}`);
    return 1;
  }
  try {
    return await runMigrations(migrationTarget(connection, table), files, say, mode);
  } finally {
    // Ending the connection releases its lock.
    await connection.end().catch(() => {});
  }
}
