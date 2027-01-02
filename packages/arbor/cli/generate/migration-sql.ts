// A generated migration's SQL, from what its name says to do and its columns, in a dialect each adapter's plugin supplies.
import type { MigrationChange, MigrationResult } from "../adapter.ts";
import type { EpochStorage } from "../../src/epoch-storage.ts";
import { isTimestampName } from "../schema/epoch-columns.ts";
import type { ColumnArg } from "./columns.ts";
import { indexName, migrationPlan, type MigrationPlan } from "./migration-plan.ts";

/** What a migration's SQL takes from its database: its names, types and keys, and what it can't do. */
export interface MigrationDialect {
  /** The words the database reserves, which a table or column named one is quoted for. */
  reserved: ReadonlySet<string>;
  /** Quotes every name, as a database whose reserved words change with its version needs. */
  quote?: (name: string) => string;
  /** Each column type's SQL; a reference takes its table's key type. */
  types: Readonly<Record<Exclude<ColumnArg["type"], "references">, string>>;
  /** A type's SQL when its column gives no size, where that isn't the type's own. */
  unsized?: Partial<Readonly<Record<Exclude<ColumnArg["type"], "references">, string>>>;
  /**
   * The key column a new table gets: a UUID made in code, with `--id integer` the database's, or
   * text made elsewhere, compared with regard to case.
   */
  key: (kind: KeyKind) => string;
  /** The type of a reference to a text or an integer key, for a table the local database doesn't have yet. */
  referenceTypes: Readonly<Record<Exclude<KeyKind, "uuid">, string>>;
  /**
   * What a string column compared with regard to case takes after its type, where the database's
   * default collation ignores case.
   */
  caseSensitive?: string;
  /** A string column's type when it holds text of any length, where `string`'s has a limit. */
  unlimitedString?: string;
  /** A default's SQL, from its literal, where a column's type needs more than the literal. */
  defaultOf?: (literal: string, column: ColumnArg) => string;
  /** What follows a table's columns in `CREATE TABLE`, after its closing parenthesis. */
  tableOptions?: string;
  /**
   * The name of a reference's foreign key, written as a constraint of its own, for a database
   * that ignores a `REFERENCES` in a column's definition; inline, without one.
   */
  foreignKeyName?: (table: string, column: string) => string;
  /** The type of `created_at` and `updated_at`. */
  timestampType: string;
  /**
   * The type of a datetime kept as a Unix time, for a database whose `datetimeStorage` says so
   * (#915): its datetime columns and timestamps take it.
   */
  unixTimeType?: string;
  /** The key type a reference takes when its table isn't in the local database yet. */
  guessedKeyType: string;
  /** A check a column gets beside its type, such as one that its JSON is valid. */
  check?: (column: ColumnArg, name: string) => string | undefined;
  /** Why the database can't add this column to an existing table, if it can't. */
  addRefusal?: (table: string, column: ColumnArg) => string | undefined;
  /** The statements that drop a column (and what has to go first), each ending in `;\n`. */
  dropColumn: (table: string, column: string, arg: ColumnArg) => string;
}

/** A key's kind: a UUID made in code, an integer the database counts, or text made elsewhere. */
export type KeyKind = "uuid" | "integer" | "text";

type SqlResult = { ok: true; sql: string } | { ok: false; error: string };

/** A name as SQL: quoted only when the database reserves it, so migrations stay readable. */
export function quotedName(dialect: MigrationDialect, name: string): string {
  if (dialect.quote !== undefined) return dialect.quote(name);
  return dialect.reserved.has(name) ? `"${name}"` : name;
}

/** A default as a SQL literal: `TRUE`, `1.5`, `'it''s'`. */
function literal(value: string | number | boolean): string {
  if (typeof value === "boolean") return value ? "TRUE" : "FALSE";
  return typeof value === "number" ? String(value) : `'${value.replaceAll("'", "''")}'`;
}

/** A column's default as SQL: its literal, as its dialect writes one for the column's type. */
function defaultSql(column: ColumnArg, dialect: MigrationDialect): string {
  const sql = literal(column.default!);
  return dialect.defaultOf?.(sql, column) ?? sql;
}

/** What a migration's SQL is written with. */
interface Writing {
  dialect: MigrationDialect;
  keys: ReadonlyMap<string, string>;
}

/**
 * A column's type, with a decimal's precision and scale: `NUMERIC(10, 2)` (#398); and a string's
 * collation, when it's compared with regard to case.
 */
function sizedType(column: ColumnArg, dialect: MigrationDialect): string {
  const kind = column.type as Exclude<ColumnArg["type"], "references">;
  const type = dialect.types[kind];
  if (kind === "string" && (column.caseSensitive === true || column.unlimited === true)) {
    return stringType(column, dialect);
  }
  if (column.precision === undefined) return dialect.unsized?.[kind] ?? type;
  const size =
    column.scale === undefined ? `${column.precision}` : `${column.precision}, ${column.scale}`;
  return `${type}(${size})`;
}

/** A string column's type: of any length when it asks, and its collation when it compares case. */
function stringType(column: ColumnArg, dialect: MigrationDialect): string {
  const base = column.unlimited === true ? dialect.unlimitedString : undefined;
  const type = base ?? dialect.unsized?.string ?? dialect.types.string;
  return column.caseSensitive === true ? `${type}${dialect.caseSensitive ?? ""}` : type;
}

/** A reference's foreign key, as its column's `REFERENCES` or a constraint of its own. */
function foreignKey(dialect: MigrationDialect, table: string, column: ColumnArg): string {
  const onDelete =
    column.onDelete === undefined ? "" : ` ON DELETE ${column.onDelete.toUpperCase()}`;
  const target = `REFERENCES ${quotedName(dialect, column.references!)} (${quotedName(dialect, "id")})${onDelete}`;
  if (dialect.foreignKeyName === undefined) return target;
  const name = quotedName(dialect, dialect.foreignKeyName(table, column.name));
  return `CONSTRAINT ${name} FOREIGN KEY (${quotedName(dialect, column.name)}) ${target}`;
}

/** The foreign keys a table's references get as constraints of their own, if its dialect writes them so. */
function foreignKeys(dialect: MigrationDialect, table: string, columns: readonly ColumnArg[]) {
  if (dialect.foreignKeyName === undefined) return [];
  return columns
    .filter((column) => column.type === "references")
    .map((column) => foreignKey(dialect, table, column));
}

/** A key's type in upper case, as an adapter may declare it in lower case (`uuid`), but not its collation's name. */
function upperType(keyType: string): string {
  return keyType.replace(/^.*?(?= COLLATE |$)/i, (type) => type.toUpperCase());
}

/**
 * A reference's type: its table's key type, from the local database, or from the kind of key the
 * reference says it has; else a guess.
 */
function referenceType(column: ColumnArg, { dialect, keys }: Writing): string {
  const known = keys.get(column.references!);
  if (known !== undefined) return known;
  const kind = column.referencedKey;
  return kind === undefined ? dialect.guessedKeyType : dialect.referenceTypes[kind];
}

/** The kind of key a new table gets, from its options. */
function keyKind({ integerId, textId }: MigrationChange["options"]): KeyKind {
  if (integerId === true) return "integer";
  return textId === true ? "text" : "uuid";
}

/** A column's definition, as `CREATE TABLE` and `ADD COLUMN` write it. */
function definition(
  table: string,
  column: ColumnArg,
  { dialect, keys }: Writing,
  notNull: boolean,
): string {
  const name = quotedName(dialect, column.name);
  if (column.type === "references") {
    const type = upperType(referenceType(column, { dialect, keys }));
    const inline =
      dialect.foreignKeyName === undefined ? ` ${foreignKey(dialect, table, column)}` : "";
    return `${name} ${type}${notNull ? " NOT NULL" : ""}${inline}`;
  }
  const parts = [name, sizedType(column, dialect)];
  if (notNull) parts.push("NOT NULL");
  if (column.default !== undefined) parts.push(`DEFAULT ${defaultSql(column, dialect)}`);
  const check = dialect.check?.(column, name);
  if (check !== undefined) parts.push(check);
  return parts.join(" ");
}

type IndexSpec = NonNullable<MigrationChange["indexes"]>[number];

/** `CREATE [UNIQUE] INDEX` for each indexed column, then each index on several. */
function indexes(
  dialect: MigrationDialect,
  table: string,
  columns: readonly ColumnArg[],
  compound: readonly IndexSpec[] = [],
): string {
  const single = columns
    .filter((column) => column.index !== "none")
    .map((column) => ({ columns: [column.name], unique: column.index === "unique" }));
  return [...single, ...compound]
    .map(({ columns: names, unique }) => {
      const on = names.map((name) => quotedName(dialect, name)).join(", ");
      const index = `${unique ? "UNIQUE " : ""}INDEX ${indexName(table, ...names)}`;
      return `CREATE ${index} ON ${quotedName(dialect, table)} (${on});\n`;
    })
    .join("");
}

/** The columns a new table gets: a composite key's are NOT NULL, and its first needs no index but the key's. */
function tableColumns({ columns, options }: MigrationChange): ColumnArg[] {
  const key = options.primaryKey ?? [];
  return columns.map((column) => {
    if (!key.includes(column.name)) return column;
    const isServedByKey = column.name === key[0] && column.index === "index";
    return { ...column, notNull: true, ...(isServedByKey && { index: "none" as const }) };
  });
}

/** `CREATE TABLE`, with its key, columns, timestamps and indexes. */
function createTable(table: string, change: MigrationChange, writing: Writing): string {
  const { dialect } = writing;
  const { primaryKey } = change.options;
  const columns = tableColumns(change);
  const lines = primaryKey === undefined ? [dialect.key(keyKind(change.options))] : [];
  for (const column of columns) {
    lines.push(definition(table, column, writing, column.notNull));
  }
  if (change.options.timestamps !== false) {
    const type = dialect.timestampType;
    for (const name of ["created_at", "updated_at"]) {
      lines.push(`${quotedName(dialect, name)} ${type} NOT NULL`);
    }
  }
  if (primaryKey !== undefined) {
    lines.push(`PRIMARY KEY (${primaryKey.map((name) => quotedName(dialect, name)).join(", ")})`);
  }
  lines.push(...foreignKeys(dialect, table, columns));
  const body = lines.join(",\n  ");
  const options = dialect.tableOptions ?? "";
  const indexed = indexes(dialect, table, columns, change.indexes);
  return `CREATE TABLE ${quotedName(dialect, table)} (\n  ${body}\n)${options};\n${indexed}`;
}

/**
 * `ADD COLUMN` for each column; a reference added later can be null, since the table may already
 * have rows.
 */
function addColumns(table: string, change: MigrationChange, writing: Writing): SqlResult {
  const { dialect } = writing;
  const { columns } = change;
  for (const column of columns) {
    const error = dialect.addRefusal?.(table, column);
    if (error !== undefined) return { ok: false, error };
  }
  const added = columns
    .map((column) => {
      const notNull = column.type !== "references" && column.notNull;
      const quoted = quotedName(dialect, table);
      const added = [`ADD COLUMN ${definition(table, column, writing, notNull)}`];
      added.push(...foreignKeys(dialect, table, [column]).map((key) => `ADD ${key}`));
      return `ALTER TABLE ${quoted} ${added.join(", ")};\n`;
    })
    .join("");
  return { ok: true, sql: added + indexes(dialect, table, columns, change.indexes) };
}

/**
 * Whether an `Add…To…` or `Remove…From…` migration has nothing to do: no columns, and for
 * `Add…To…` no indexes either.
 */
function hasNothingToDo(change: MigrationChange, kind: MigrationPlan["kind"]): boolean {
  if (kind === "create" || change.columns.length > 0) return false;
  return kind !== "add" || (change.indexes ?? []).length === 0;
}

/** The SQL for the migration the change names, or why it can't be written. */
function migrationFor(change: MigrationChange, writing: Writing): SqlResult {
  const { name, columns } = change;
  const named = migrationPlan(name);
  const plan =
    change.table === undefined || named.kind === "empty"
      ? named
      : { ...named, table: change.table };
  if (plan.kind === "empty") {
    return columns.length > 0
      ? {
          ok: false,
          error: `${name}: columns only go with Create…, Add…To… or Remove…From… migrations`,
        }
      : { ok: true, sql: "-- Write the migration's SQL here.\n" };
  }
  if (hasNothingToDo(change, plan.kind)) {
    return { ok: false, error: `${name}: name the columns to ${plan.kind} (sku:string)` };
  }
  if (plan.kind === "create") return { ok: true, sql: createTable(plan.table, change, writing) };
  if (plan.kind === "add") return addColumns(plan.table, change, writing);
  const dropped = columns.map((column) =>
    writing.dialect.dropColumn(plan.table, column.name, column),
  );
  return { ok: true, sql: dropped.join("") };
}

/** Notes for references to tables the local database doesn't have yet: their key type is a guess. */
function referenceNotes(change: MigrationChange, dialect: MigrationDialect): string[] {
  // A removed reference's type isn't written, so nothing was guessed.
  if (migrationPlan(change.name).kind === "remove") return [];
  return change.columns
    .filter(
      (column) =>
        column.type === "references" &&
        !change.keys.has(column.references!) &&
        column.referencedKey === undefined,
    )
    .map(
      (column) =>
        `${column.references} isn't in the local database yet, so ${column.name} is ${dialect.guessedKeyType}`,
    );
}

/** The dialect with its datetimes and timestamps of the Unix time's type, when the database keeps them so. */
function withUnixTimes(
  dialect: MigrationDialect,
  storage: EpochStorage | undefined,
): MigrationDialect {
  const type = storage === undefined ? undefined : dialect.unixTimeType;
  if (type === undefined) return dialect;
  return { ...dialect, types: { ...dialect.types, datetime: type }, timestampType: type };
}

/**
 * Notes for datetimes a database keeps as Unix times (#915) whose names aren't `…_at`: `arbor
 * schema` reads such an integer as an integer, so each needs a name or an override.
 */
function unixTimeNotes(change: MigrationChange, dialect: MigrationDialect): string[] {
  const storage = change.datetimeStorage;
  const plan = migrationPlan(change.name);
  if (storage === undefined || plan.kind === "remove" || dialect.unixTimeType === undefined)
    return [];
  return change.columns
    .filter((column) => column.type === "datetime" && !isTimestampName(column.name))
    .map(
      ({ name }) =>
        `${plan.table}.${name} is ${dialect.unixTimeType}, which arbor schema reads as an integer, not a Date; ` +
        `name it ${name}_at, or override it in its Model as { type: "datetime", storage: "${storage}" }`,
    );
}

/**
 * A migration's SQL in the dialect given: a table created, columns added or removed, or an empty
 * migration, as its name says (`CreateProducts`, `AddSkuToProducts`, …), with a note for each key
 * type it guessed and each Unix-time datetime not named `…_at`.
 */
export function migrationSql(change: MigrationChange, given: MigrationDialect): MigrationResult {
  const dialect = withUnixTimes(given, change.datetimeStorage);
  const result = migrationFor(change, { dialect, keys: change.keys });
  if (!result.ok) return result;
  const notes = [...referenceNotes(change, dialect), ...unixTimeNotes(change, given)];
  return notes.length === 0 ? result : { ...result, notes };
}
