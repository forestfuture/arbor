// Reads the current database's tables, their columns and their indexes from MySQL's and MariaDB's information_schema, with their checks; and a table's column names.
import type { TableIndex } from "@forestfuture/arbor/cli";
import { readChecks, type TableChecks } from "./checks.ts";
import type { Query } from "./client.ts";

/** One column as information_schema describes it. */
export interface Column {
  table: string;
  name: string;
  /** Its type's name, in lower case: `varchar`, `tinyint`, `enum`. */
  dataType: string;
  /** Its type as the server writes it: `varchar(40)`, `tinyint(1)`, `enum('a','b')`, `bigint unsigned`. */
  columnType: string;
  notNull: boolean;
  /** Its default as the server writes it back (MariaDB quotes a string's), or null for none. */
  defaultValue: string | null;
  /** `auto_increment`, `DEFAULT_GENERATED` (MySQL's mark on an expression default), …. */
  extra: string;
  /** A decimal's digits in all and after the point; null for any other type. */
  precision: number | null;
  scale: number | null;
  /** Its place in the primary key, from 1, as the key lists its columns; null outside it. */
  keyPosition: number | null;
  /**
   * Its collation, where it isn't the one a column of a new utf8mb4 table gets on this server
   * (`utf8mb4_bin`, from its own or its table's); else null.
   */
  collation: string | null;
  /** The names one `CHECK (… IN …)` restricts it to (#64), if any. */
  restrictedTo?: string[];
  /** Whether a CHECK holds it to valid JSON (`json_valid`), as MariaDB's JSON columns are. */
  checkedJson: boolean;
}

/** The current database's own tables, not its views. */
const ownTables = `t.TABLE_SCHEMA = DATABASE() AND t.TABLE_TYPE = 'BASE TABLE'`;

const columnsQuery = `
SELECT c.TABLE_NAME AS \`table\`, c.COLUMN_NAME AS \`name\`, LOWER(c.DATA_TYPE) AS dataType,
  c.COLUMN_TYPE AS columnType, c.IS_NULLABLE = 'NO' AS notNull, c.COLUMN_DEFAULT AS defaultValue,
  c.EXTRA AS extra,
  CASE WHEN c.DATA_TYPE IN ('decimal', 'numeric') THEN c.NUMERIC_PRECISION END AS \`precision\`,
  CASE WHEN c.DATA_TYPE IN ('decimal', 'numeric') THEN c.NUMERIC_SCALE END AS scale,
  k.ORDINAL_POSITION AS keyPosition,
  CASE WHEN c.COLLATION_NAME <> COLLATION(CONVERT('' USING utf8mb4)) THEN c.COLLATION_NAME END
    AS collation
FROM information_schema.TABLES t
JOIN information_schema.COLUMNS c ON c.TABLE_SCHEMA = t.TABLE_SCHEMA AND c.TABLE_NAME = t.TABLE_NAME
LEFT JOIN information_schema.KEY_COLUMN_USAGE k ON k.TABLE_SCHEMA = c.TABLE_SCHEMA
  AND k.TABLE_NAME = c.TABLE_NAME AND k.COLUMN_NAME = c.COLUMN_NAME AND k.CONSTRAINT_NAME = 'PRIMARY'
WHERE ${ownTables}
ORDER BY c.TABLE_NAME, c.ORDINAL_POSITION`;

/** Each CHECK of the current database's tables, on MySQL, where a check's name is the schema's. */
const mysqlChecksQuery = `
SELECT tc.TABLE_NAME AS \`table\`, cc.CHECK_CLAUSE AS clause
FROM information_schema.CHECK_CONSTRAINTS cc
JOIN information_schema.TABLE_CONSTRAINTS tc ON tc.CONSTRAINT_SCHEMA = cc.CONSTRAINT_SCHEMA
  AND tc.CONSTRAINT_NAME = cc.CONSTRAINT_NAME AND tc.CONSTRAINT_TYPE = 'CHECK'
WHERE cc.CONSTRAINT_SCHEMA = DATABASE()`;

/** Each CHECK on MariaDB, whose CHECK_CONSTRAINTS names each one's table. */
const mariadbChecksQuery = `
SELECT TABLE_NAME AS \`table\`, CHECK_CLAUSE AS clause
FROM information_schema.CHECK_CONSTRAINTS WHERE CONSTRAINT_SCHEMA = DATABASE()`;

/** Each table's checks, read, by table. */
async function checksByTable(query: Query, mariadb: boolean): Promise<Map<string, TableChecks>> {
  const clauses = new Map<string, string[]>();
  for (const row of await query(mariadb ? mariadbChecksQuery : mysqlChecksQuery)) {
    const table = String(row["table"]);
    clauses.set(table, [...(clauses.get(table) ?? []), String(row["clause"])]);
  }
  // MySQL writes a check's clause escaped once more than it is (#700); MariaDB doesn't.
  return new Map([...clauses].map(([table, each]) => [table, readChecks(each, !mariadb)]));
}

/** A column as the columns query reads it: its flags as 0 or 1, its digits as numbers or text. */
interface ColumnRow {
  table: string;
  name: string;
  dataType: string;
  columnType: string;
  notNull: number;
  defaultValue: string | null;
  extra: string | null;
  precision: number | string | null;
  scale: number | string | null;
  keyPosition: number | string | null;
  collation: string | null;
}

/** A row as a column: its flags as booleans, its digits as numbers. */
function columnOf(row: ColumnRow, checks: TableChecks | undefined): Column {
  const digits = (value: number | string | null) => (value === null ? null : Number(value));
  return {
    ...row,
    notNull: Number(row.notNull) === 1,
    extra: row.extra ?? "",
    precision: digits(row.precision),
    scale: digits(row.scale),
    keyPosition: digits(row.keyPosition),
    restrictedTo: checks?.lists.get(row.name),
    checkedJson: checks?.json.has(row.name) ?? false,
  };
}

/** Every column of the current database's tables, by table, in column order. */
export async function columnsByTable(
  query: Query,
  mariadb: boolean,
): Promise<Map<string, Column[]>> {
  const checks = await checksByTable(query, mariadb);
  const byTable = new Map<string, Column[]>();
  for (const row of await query(columnsQuery)) {
    const column = columnOf(row as unknown as ColumnRow, checks.get(String(row["table"])));
    byTable.set(column.table, [...(byTable.get(column.table) ?? []), column]);
  }
  return byTable;
}

/** The names of a table's columns in the current database, in order; none when there's no such table. */
export async function columnNames(query: Query, table: string): Promise<string[]> {
  const rows = await query(
    `SELECT COLUMN_NAME AS name FROM information_schema.COLUMNS
     WHERE TABLE_SCHEMA = DATABASE() AND TABLE_NAME = ? ORDER BY ORDINAL_POSITION`,
    [table],
  );
  return rows.map((row) => String(row["name"]));
}

/** Each part of each index of the current database's tables, but a key's, in order. */
const indexPartsQuery = `SELECT TABLE_NAME AS \`table\`, INDEX_NAME AS name, NON_UNIQUE AS nonUnique,
  COLUMN_NAME AS \`column\`
FROM information_schema.STATISTICS
WHERE TABLE_SCHEMA = DATABASE() AND INDEX_NAME <> 'PRIMARY'
ORDER BY TABLE_NAME, INDEX_NAME, SEQ_IN_INDEX`;

/** One part of an index: a column, or none for an expression. */
interface IndexPart {
  table: string;
  name: string;
  nonUnique: number | string;
  column: string | null;
}

/** An index from its parts, in order; none when one is an expression. */
function indexOf(parts: readonly IndexPart[]): TableIndex[] {
  if (parts.some((part) => part.column === null)) return [];
  const { name, nonUnique } = parts[0]!;
  return [{ name, columns: parts.map((part) => part.column!), unique: Number(nonUnique) === 0 }];
}

/**
 * Each table's indexes, by table, by their names (#749): each one's columns in order, and whether
 * it's unique. A key's, and one on an expression, are left out.
 */
export async function indexesByTable(query: Query): Promise<Map<string, TableIndex[]>> {
  const byTable = new Map<string, Map<string, IndexPart[]>>();
  for (const part of (await query(indexPartsQuery)) as unknown as IndexPart[]) {
    const indexes = byTable.get(part.table) ?? new Map<string, IndexPart[]>();
    indexes.set(part.name, [...(indexes.get(part.name) ?? []), part]);
    byTable.set(part.table, indexes);
  }
  return new Map(
    [...byTable].map(([table, indexes]) => [table, [...indexes.values()].flatMap(indexOf)]),
  );
}
