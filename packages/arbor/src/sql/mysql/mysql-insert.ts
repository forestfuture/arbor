// MySQL's insert (#697): its rows (one row's VALUES or rows read from JSON, named `new`), and ON DUPLICATE KEY UPDATE, which fires on any unique index, in place of ON CONFLICT.
import type { Out } from "../sql-writer.ts";
import type { Insert, OwnedColumn, UpdateConflict, UpsertSet } from "../tree.ts";
import type { MysqlWriter } from "./mysql-writer.ts";

/** What the row an upsert would have inserted is named: one row's alias, or its JSON_TABLE's. */
export const incomingRow = "new";

/** `insert` as SQL, the values it binds added to `out` in their placeholders' order. */
export function writeMysqlInsert(writer: MysqlWriter, insert: Insert, out: Out): string {
  const rows = writeRows(writer, insert, out);
  const conflict = writeConflict(writer, insert, out);
  return `INSERT INTO ${writer.quote(insert.table)} ${rows}${conflict}`;
}

/**
 * The columns and where their rows come from. One row's VALUES takes the row alias an update
 * reads its values by; rows read from JSON are its JSON_TABLE's, named the same.
 */
function writeRows(
  writer: MysqlWriter,
  { table, columns, rows, conflict }: Insert,
  out: Out,
): string {
  const list = `(${writer.quotedList(columns)})`;
  const alias = conflict?.kind === "update" ? ` AS ${incomingRow}` : "";
  if (rows.kind === "defaultValues") return `() VALUES ()${alias}`;
  if (rows.kind === "values") {
    const values = rows.values.map((value) => writer.expr(value, out)).join(", ");
    return `${list} VALUES (${values})${alias}`;
  }
  const { select, from } = writer.jsonRows(writer.quote(table), columns, rows, out);
  return `${list} SELECT ${select} FROM ${from}`;
}

/**
 * ON DUPLICATE KEY UPDATE, which has no conflict target: it fires on any unique index, so an
 * upsert can match on the primary key alone. A skipped row sets its key to itself, which changes
 * nothing, where `INSERT IGNORE` would also hide a value that fails to convert. Assignments run
 * left to right, each seeing the ones before it: the touch is assigned first, so it compares the
 * row as it was, and the `ownedBy` columns last, so every assignment checks the owner it had.
 */
function writeConflict(writer: MysqlWriter, insert: Insert, out: Out): string {
  const { table, keys, conflict } = insert;
  if (conflict === undefined) return "";
  if (conflict.kind === "update") refuseTarget(writer, conflict, keys);
  if (conflict.kind === "skip" || conflict.sets.length === 0) {
    const column = keys[0]!;
    const own = writer.expr({ kind: "column", table, column }, out);
    return ` ON DUPLICATE KEY UPDATE ${writer.quote(column)} = ${own}`;
  }
  const assignments: [string, string][] = [];
  if (conflict.touch !== undefined) {
    assignments.push([conflict.touch, writeTouch(writer, { table, conflict }, out)]);
  }
  const isOwner = (column: string) => conflict.ownedBy.some((owner) => owner.column === column);
  const sets = [
    ...conflict.sets.filter(({ column }) => !isOwner(column)),
    ...conflict.sets.filter(({ column }) => isOwner(column)),
  ];
  for (const set of sets) assignments.push([set.column, writer.setValue(set.value, out)]);
  const owned = writeOwned(writer, table, conflict.ownedBy);
  const written = assignments.map(([column, value]) => {
    const kept = writer.expr({ kind: "column", table, column }, out);
    const assigned = owned === undefined ? value : `IF(${owned}, ${value}, ${kept})`;
    return `${writer.quote(column)} = ${assigned}`;
  });
  return ` ON DUPLICATE KEY UPDATE ${written.join(", ")}`;
}

/** Refuses an upsert that names its conflict target, other than the primary key: MySQL can't. */
function refuseTarget(
  writer: MysqlWriter,
  { target }: UpdateConflict,
  keys: readonly string[],
): void {
  if (target.length === keys.length && keys.every((key) => target.includes(key))) return;
  throw new TypeError(
    `${writer.databaseName} can't name the unique index an upsert matches on: it updates the row any unique ` +
      `index finds, so uniqueBy (${target.join(", ")}) can't be honored; leave uniqueBy out`,
  );
}

/** The touch's new value: the clashing row's own when every set value is unchanged (#36). */
function writeTouch(
  writer: MysqlWriter,
  { table, conflict }: { table: string; conflict: UpdateConflict },
  out: Out,
): string {
  const touch = conflict.touch!;
  const sets: readonly UpsertSet[] = conflict.sets;
  const unchanged = sets.map((set) => writer.unchanged(table, set, out)).join(" AND ");
  const kept = writer.expr({ kind: "column", table, column: touch }, out);
  const given = writer.expr({ kind: "incoming", column: touch }, out);
  return `CASE WHEN ${unchanged} THEN ${kept} ELSE ${given} END`;
}

/**
 * Whether the clashing row already has the new row's `ownedBy` values (#451), text compared
 * exactly. The clause has no WHERE, so each assignment keeps the row's own value when it hasn't.
 */
function writeOwned(writer: MysqlWriter, table: string, ownedBy: readonly OwnedColumn[]) {
  if (ownedBy.length === 0) return undefined;
  const out: Out = { params: [] };
  const same = ownedBy.map(({ column, isText }) => {
    const clashing = writer.expr({ kind: "column", table, column }, out);
    const exactly = isText ? ` COLLATE ${writer.exactCollation}` : "";
    return `${clashing}${exactly} = ${writer.expr({ kind: "incoming", column }, out)}`;
  });
  return same.join(" AND ");
}
