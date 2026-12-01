// An insert's SQL, written from its tree: its rows, what a clash does (skip it, or update the clashing row, #36, #451) and what it returns.
import type { Out, SqlWriter } from "./sql-writer.ts";
import type { Insert, Returning, UpdateConflict } from "./tree.ts";

/** `insert` as SQL, the values it binds added to `out` in their placeholders' order. */
export function writeInsert(writer: SqlWriter, insert: Insert, out: Out): string {
  const table = writer.quote(insert.table);
  const rows = writeRows(writer, insert, out);
  const conflict = writeConflict(writer, insert, out);
  return `INSERT INTO ${table} ${rows}${conflict}${writeReturning(writer, insert.returning)}`;
}

/** The columns and where their rows come from: one row's values, or rows read from JSON. */
function writeRows(writer: SqlWriter, { table, columns, rows }: Insert, out: Out): string {
  if (rows.kind === "defaultValues") return "DEFAULT VALUES";
  const list = `(${quotedList(writer, columns)})`;
  if (rows.kind === "values") {
    return `${list} VALUES (${rows.values.map((value) => writer.expr(value, out)).join(", ")})`;
  }
  const { select, from } = writer.jsonRows(writer.quote(table), columns, rows, out);
  // `WHERE true` keeps SQLite from reading ON CONFLICT as part of the SELECT.
  return `${list} SELECT ${select} FROM ${from} WHERE true`;
}

/**
 * `ON CONFLICT DO NOTHING`, or `ON CONFLICT (…) DO UPDATE SET` the `sets`, and `touch` when one
 * of them changes (#36), `WHERE` the clashing row already has the new row's `ownedBy` values
 * (#451); with nothing to set, `DO NOTHING`.
 */
function writeConflict(writer: SqlWriter, { table, conflict }: Insert, out: Out): string {
  if (conflict === undefined) return "";
  if (conflict.kind === "skip") return " ON CONFLICT DO NOTHING";
  const target = quotedList(writer, conflict.target);
  if (conflict.sets.length === 0) return ` ON CONFLICT (${target}) DO NOTHING`;
  const written = conflict.sets.map(
    (set) => `${writer.quote(set.column)} = ${writer.setValue(set.value, out)}`,
  );
  if (conflict.touch !== undefined) {
    written.push(writeTouch(writer, { table, conflict, touch: conflict.touch }, out));
  }
  const where = writeOwnedBy(writer, { table, ownedBy: conflict.ownedBy }, out);
  return ` ON CONFLICT (${target}) DO UPDATE SET ${written.join(", ")}${where}`;
}

/**
 * `touch` set to the new row's value only when a set value changes: a clashing row written again
 * as it was keeps its own (#36). Each set value is compared as it's written, so a fragment's
 * values are bound again (#531).
 */
function writeTouch(
  writer: SqlWriter,
  { table, conflict, touch }: { table: string; conflict: UpdateConflict; touch: string },
  out: Out,
): string {
  const unchanged = conflict.sets.map((set) => writer.unchanged(table, set, out)).join(" AND ");
  const kept = writer.expr({ kind: "column", table, column: touch }, out);
  const given = writer.expr({ kind: "incoming", column: touch }, out);
  return `${writer.quote(touch)} = CASE WHEN ${unchanged} THEN ${kept} ELSE ${given} END`;
}

/** ` WHERE "t"."a" = excluded."a" AND …`: the clashing row already has the new row's values. */
function writeOwnedBy(
  writer: SqlWriter,
  { table, ownedBy }: { table: string; ownedBy: readonly string[] },
  out: Out,
): string {
  if (ownedBy.length === 0) return "";
  const same = ownedBy.map((column) => {
    const clashing = writer.expr({ kind: "column", table, column }, out);
    return `${clashing} = ${writer.expr({ kind: "incoming", column }, out)}`;
  });
  return ` WHERE ${same.join(" AND ")}`;
}

/** ` RETURNING` the whole row, or these columns, or nothing. */
function writeReturning(writer: SqlWriter, returning: Returning | undefined): string {
  if (returning === undefined) return "";
  if (returning.kind === "row") return " RETURNING *";
  return ` RETURNING ${quotedList(writer, returning.columns)}`;
}

/** Columns' names, quoted and listed: `"a", "b"`. */
function quotedList(writer: SqlWriter, columns: readonly string[]): string {
  return columns.map((column) => writer.quote(column)).join(", ");
}
