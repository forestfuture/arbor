// The names a `CHECK (… IN …)` restricts a column to, from the clauses MySQL and MariaDB write back (#64), and whether a column is checked to hold JSON.
import { literalTexts, stringLiteral } from "./literals.ts";

/** A table's CHECK constraint, as its catalog has it. */
export interface CheckConstraint {
  table: string;
  /** `(\`status\` in (_utf8mb4'draft',_utf8mb4'published'))`, or MariaDB's `` `status` in ('draft','published') ``. */
  clause: string;
}

/** A column as a clause names it: in backticks, a doubled backtick inside. */
const columnName = "`(?:[^`]|``)+`";

/** A list of string literals: `'draft','it''s'`. */
const stringList = `${stringLiteral}(?:,${stringLiteral})*`;

/**
 * `status in ('draft','published')`, alone or with `status is null or` before it or
 * `or status is null` after it, as a clause reads once its parentheses and charsets are gone.
 */
const inList = new RegExp(
  String.raw`^(?:(${columnName}) is null or )?(${columnName}) in (${stringList})(?: or (${columnName}) is null)?$`,
);

/** `json_valid(column)`: the check MariaDB gives a JSON column, which is LONGTEXT there. */
const jsonValid = new RegExp(String.raw`^json_valid (${columnName})$`);

/**
 * A clause without its parentheses and charset introducers (`_utf8mb4'a'`), its spaces collapsed
 * and its keywords in lower case, outside its string literals. MySQL escapes its clauses' text once
 * more than it writes it (`\'` for a quote), which is undone first.
 */
function bare(clause: string, escapedTwice: boolean): string {
  const text = escapedTwice ? clause.replace(/\\(.)/gs, "$1") : clause;
  return text
    .split(new RegExp(`(${stringLiteral}|${columnName})`))
    .map((part, index) => (index % 2 === 1 ? part : bareCode(part)))
    .join("")
    .replace(/ ?, ?/g, ",")
    .trim();
}

/** A part of a clause outside its literals and names: no parentheses or introducers, in lower case. */
function bareCode(part: string): string {
  return part
    .replace(/\b_[a-z\d]+$/i, "")
    .replace(/[()]/g, " ")
    .replace(/\s+/g, " ")
    .toLowerCase();
}

/** A column name without its backticks. */
const unquoted = (name: string) => name.slice(1, -1).replaceAll("``", "`");

/** The column a list restricts, unless its `is null` names another one. */
function restrictedColumn(match: RegExpExecArray): string | undefined {
  const column = unquoted(match[2]!);
  const nullable = [match[1], match[4]].filter((name) => name !== undefined).map(unquoted);
  return nullable.every((name) => name === column) ? column : undefined;
}

/** What one clause restricts: a column, with its list when it has one (`= 'x'` restricts it too). */
function restriction(clause: string): { column: string; names?: string[] } | undefined {
  const list = inList.exec(clause);
  if (list !== null) {
    const column = restrictedColumn(list);
    return column === undefined ? undefined : { column, names: literalTexts(list[3]!) };
  }
  const single = new RegExp(`^(${columnName}) = ${stringLiteral}$`).exec(clause);
  return single === null ? undefined : { column: unquoted(single[1]!) };
}

/** A table's checks, read: each column one list restricts it to, and its columns checked as JSON. */
export interface TableChecks {
  lists: Map<string, string[]>;
  json: Set<string>;
}

/**
 * A table's checks: each column that one CHECK restricts to a list of strings, with the list (a
 * column a second CHECK on it also restricts isn't one, as on Postgres), and each column checked
 * with `json_valid`.
 */
export function readChecks(clauses: readonly string[], escapedTwice: boolean): TableChecks {
  const found = new Map<string, (string[] | undefined)[]>();
  const json = new Set<string>();
  for (const clause of clauses.map((each) => bare(each, escapedTwice))) {
    const valid = jsonValid.exec(clause);
    if (valid !== null) json.add(unquoted(valid[1]!));
    const restricted = restriction(clause);
    if (restricted !== undefined) {
      found.set(restricted.column, [...(found.get(restricted.column) ?? []), restricted.names]);
    }
  }
  const lists = new Map<string, string[]>();
  for (const [column, [only, ...others]] of found) {
    if (others.length === 0 && only !== undefined) lists.set(column, only);
  }
  return { lists, json };
}
