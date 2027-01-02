// The key `--primary-key shop_id,id` gives a new table: several of the columns it's generated with (#650), checked before anything is written.
import { underscore } from "../../src/naming.ts";
import type { ColumnArg } from "./columns.ts";

/** What a key is checked against: the new table and its columns, and what else the command was given. */
interface KeyedTable {
  /** The migration's or the Model's name, as given. */
  name: string;
  /** The table it creates, if it creates one. */
  table: string | undefined;
  columns: readonly ColumnArg[];
  /** Whether `--id` was given too. */
  hasId: boolean;
}

type CompositeKey = { ok: true; columns: string[] } | { ok: false; error: string };

/** The columns `given` names (`shop_id,id`, or as attributes, `shopId,id`), or why they can't be a key. */
export function compositeKeyOf(given: string, keyed: KeyedTable): CompositeKey {
  const columns = given
    .split(",")
    .map((name) => underscore(name.trim()))
    .filter((name) => name !== "");
  const error = problemWith(columns, keyed);
  return error === undefined ? { ok: true, columns } : { ok: false, error };
}

/** Why `names` can't be the table's key, if they can't. */
function problemWith(names: readonly string[], keyed: KeyedTable): string | undefined {
  if (keyed.hasId) return "Give --primary-key or --id, not both";
  if (keyed.table === undefined) return `${keyed.name}: --primary-key only goes with a new table`;
  const repeated = names.find((name, index) => names.indexOf(name) !== index);
  if (repeated !== undefined) return `--primary-key names ${repeated} twice`;
  if (names.length < 2) return "--primary-key names two columns or more, as shop_id,id";
  return columnProblem(names, keyed);
}

/** The first of `names` that isn't a column the table can have in its key. */
function columnProblem(
  names: readonly string[],
  { table, columns }: KeyedTable,
): string | undefined {
  for (const name of names) {
    const column = columns.find((each) => each.name === name);
    if (column === undefined) {
      return `--primary-key: ${table} has no column ${name}; name columns this command gives it`;
    }
    if (column.unlimited === true || column.type === "json" || column.type === "binary") {
      return `--primary-key: ${name} can't be in a key, as MySQL can't index its type; use string`;
    }
  }
  return undefined;
}
