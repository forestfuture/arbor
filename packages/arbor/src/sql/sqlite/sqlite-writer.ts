// SQLite's SQL, which is D1's and any other SQLite's: bulk rows and lists read from JSON with json_each, an offset only after a limit, and the stale guard as a check of changes() sent after the write.
import { hexOf } from "../../binary-values.ts";
import { type Out, type RowsSource, SqlWriter, type Written } from "../sql-writer.ts";
import { globPattern, likeEscape, likePattern } from "../text-patterns.ts";
import {
  type GuardedWrite,
  type InList,
  type JsonRows,
  param,
  type PlaceInList,
  type Select,
  type TextPattern,
  type ValueList,
} from "../tree.ts";

/** How a `json_each` row reads back one of a list's cells: bytes from their hex text (#20), and text lowercased where its case is ignored (#745). */
function listCell({ isBinary, foldsCase }: ValueList): string {
  if (isBinary) return "unhex(value)";
  return foldsCase === true ? "lower(value)" : "value";
}

/** A binary attribute's cells, each bytes, as hex text: what JSON can hold. */
function hexCells(cells: readonly unknown[]): (string | null)[] {
  return (cells as readonly (Uint8Array | null)[]).map((cell) =>
    cell === null ? null : hexOf(cell),
  );
}

/** Writes SQLite's SQL. */
export class SqliteWriter extends SqlWriter {
  /** Every placeholder is `?`, bound in order. */
  placeholder(): string {
    return "?";
  }

  /** Each row is a JSON array, its cells read by index; bytes are hex text in the JSON (#20). */
  jsonRows(_table: string, _columns: readonly string[], rows: JsonRows, out: Out): RowsSource {
    const select = rows.cells
      .map((type, index) => {
        const cell = `value ->> '$[${index}]'`;
        return type === "binary" ? `unhex(${cell})` : cell;
      })
      .join(", ");
    return { select, from: `json_each(${this.expr(rows.json, out)})` };
  }

  inList({ value, list }: InList, out: Out): string {
    const written = this.expr(value, out);
    return `${written} IN (SELECT ${listCell(list)} FROM json_each(${this.#bindJson(list, out)}))`;
  }

  /** `IS` matches a NULL in the list too; the first place a value has is its own. */
  placeInList({ value, list }: PlaceInList, out: Out): string {
    const bound = this.#bindJson(list, out);
    return `(SELECT MIN(key) FROM json_each(${bound}) WHERE ${listCell(list)} IS ${this.expr(value, out)})`;
  }

  /**
   * The write, then a check of `changes()`, which is the write's, sent just before it in the
   * batch. A JSON path that isn't one fails the batch, and SQLite's message repeats it (#357).
   */
  writeGuarded({ write, marker }: GuardedWrite): Written[] {
    const out: Out = { params: [] };
    const path = `CASE WHEN changes() = 0 THEN ${this.expr(marker, out)} ELSE '$' END`;
    const check = `SELECT json_extract('{}', ${path}) AS stale`;
    return [this.write(write), { sql: check, params: out.params }];
  }

  /**
   * SQLite's `LIKE` ignores ASCII case, as its `lower()` does, so it ignores case as it is, and a
   * `NOCASE` column's index can serve it. `GLOB` matches case exactly, as `=` does.
   */
  override textPattern(pattern: TextPattern, out: Out): string {
    const column = this.expr(pattern.value, out);
    const { caseSensitive, isFiltered } = pattern;
    if (caseSensitive)
      return `${column} GLOB ${this.bindText(globPattern(pattern), isFiltered, out)}`;
    const bound = this.bindText(likePattern(pattern), isFiltered, out);
    return `${column} LIKE ${bound} ESCAPE '${likeEscape}'`;
  }

  /** SQLite only accepts an offset after a limit, and a limit of -1 is none. */
  override pagination({ limit, offset }: Select, out: Out): string {
    if (limit === undefined && offset === undefined) return "";
    const limited = ` LIMIT ${this.expr(limit ?? param(-1), out)}`;
    return offset === undefined ? limited : `${limited} OFFSET ${this.expr(offset, out)}`;
  }

  /** A list bound as one JSON array, which has no bytes, so they're bound as hex text (#20). */
  #bindJson(list: ValueList, out: Out): string {
    const cells = list.isBinary ? hexCells(list.cells) : list.cells;
    return this.bindList(list, JSON.stringify(cells), out);
  }
}
