// A hasMany's counter caches on its owner (#61): the counters its records' belongsTos keep there, the one it reads, what removing records through it counts out, and resetCounters.
import { attributeFor } from "./attribute.ts";
import {
  type Compiled,
  type CompiledSql,
  type CompiledTree,
  updateByKey,
  countOf,
  isCompiledSql,
} from "./compiler.ts";
import { storedParam } from "./condition-values.ts";
import { touchAssignments } from "./counters.ts";
import { addToCount, countersOf, type CounterCache } from "./counter-caches.ts";
import { compileCountersChange, keyed } from "./counter-sql.ts";
import type { Executor } from "./executor.ts";
import { modelOf, type Model, type ModelClass, type QueryableClass } from "./model.ts";
import { type ColumnSet, type Expr, selectValue, type Update } from "./sql/tree.ts";
import type { QueryDescription } from "./query.ts";
import { state } from "./record-state.ts";
import { queryOf } from "./query.ts";
import { linkKey } from "./primary-key.ts";
import {
  isOtherSide,
  resolveAssociation,
  type ResolvedAssociation,
} from "./resolved-association.ts";
import type { StatementResult } from "./driver.ts";
import { rowsAffectedOf, runAlone, Statement, statementParts } from "./statement.ts";

/**
 * The counter caches a hasMany's records are counted in on its owner: those of the target's
 * belongsTos with the same foreign key pointing at the same key of the owner's Model, or one it
 * extends (and with `as`, naming the owner's type). Removing its records counts them out of each.
 */
function ownersCounters(association: ResolvedAssociation): readonly CounterCache[] {
  const known = countersByHasMany.get(association);
  if (known !== undefined) return known;
  const { owner, target, definition, type, hops } = association;
  const counters =
    definition.kind !== "hasMany" || hops !== undefined
      ? []
      : countersOf(target).filter(
          (each) =>
            isOtherSide(each.link, association) &&
            (owner === each.target || owner.prototype instanceof each.target) &&
            each.type?.value === type?.value,
        );
  countersByHasMany.set(association, counters);
  return counters;
}

/**
 * The one of its counters a hasMany reads: the attribute named
 * for the association (`replies` → `repliesCount`), or its `counterCache`.
 */
function namedCounter(association: ResolvedAssociation): CounterCache | undefined {
  const { counterCache } = association.definition;
  const named = typeof counterCache === "string" ? counterCache : `${association.name}Count`;
  return ownersCounters(association).find((counter) => counter.attribute === named);
}

/**
 * The counter a hasMany reads for `size`: its `namedCounter`, while active. So a hasMany narrowed
 * by a scope, under another name, counts its rows rather than reading a count of them all.
 */
function readCounter(association: ResolvedAssociation): CounterCache | undefined {
  const counter = namedCounter(association);
  return counter?.isActive === true ? counter : undefined;
}

/** Each hasMany's counter caches, once found. Derived from the classes only. */
const countersByHasMany = new WeakMap<ResolvedAssociation, readonly CounterCache[]>();

/**
 * How many records `owner`'s hasMany has by its counter cache (`null` is
 * 0); undefined without one, while it's `active: false`, or when the owner's counter wasn't loaded
 * (left out of `select`).
 */
export function ownersCount(owner: Model, association: ResolvedAssociation): number | undefined {
  const counter = readCounter(association);
  const ownerState = owner[state];
  if (counter?.isActive !== true || !(counter.attribute in ownerState.attributes())) {
    return undefined;
  }
  return Number(ownerState.read(counter.attribute) ?? 0);
}

/**
 * `statement`, which removes the rows `query` matches from `owner`'s hasMany (deleting them, or
 * nullifying their key), with each of the owner's counters taken down by how many it removes, in
 * the same batch: in one statement where the database's writer can count the removed rows
 * (Postgres) and the removal can't change the owner's row, or by a COUNT of the rows `query`
 * matches sent just before it. Once written, a loaded owner's counters change by how many it
 * removed. Without a counter cache, `statement` itself.
 */
export function countedOut(
  statement: Statement,
  owner: Model,
  association: ResolvedAssociation,
  query: QueryDescription,
): Statement {
  const counters = ownersCounters(association);
  if (counters.length === 0) return statement;
  const { executor, queries, landed } = statement[statementParts];
  // Every counter is on the owner's row, found by the hasMany's key: one UPDATE changes them all.
  const key = keyed(
    counters[0]!,
    linkKey(counters[0]!.targetKeyNames.map((name) => owner[state].read(name))),
  );
  const decrement = (by: Expr) => compileCountersChange(counters, { change: "-", by }, key);
  const countOut = (removed: number) => {
    for (const { attribute } of counters) addToCount(owner, attribute, -removed);
  };
  const isOneStatement = queries.length === 1 && !isOwnRecord(owner, association);
  const counted = isOneStatement ? countedRemoval(executor, queries[0]!, decrement) : undefined;
  if (counted !== undefined) {
    const removedBy = (results: readonly StatementResult[]) =>
      Number(results[0]?.rows[0]?.["removed"] ?? 0);
    const counting = new Statement(executor, [counted], (results) => {
      landed(results);
      countOut(removedBy(results));
    });
    return counting.affecting(removedBy);
  }
  const count = decrement({ kind: "subquery", select: countOf(query) });
  return statement.precededBy([count], (results) => countOut(rowsAffectedOf(results)));
}

/**
 * `removal` and the counters `decrement` takes down by the rows it removed, as one statement,
 * where its database's writer writes one; undefined otherwise.
 */
function countedRemoval(
  executor: Executor,
  removal: Compiled,
  decrement: (by: Expr) => CompiledTree<Update>,
): CompiledSql | undefined {
  if (isCompiledSql(removal)) return undefined;
  const { tree, model } = removal;
  if (tree.kind !== "update" && tree.kind !== "delete") return undefined;
  const decrements = [decrement({ kind: "removedCount" }).tree];
  const written = executor.writer.writeCountedRemoval({
    kind: "countedRemoval",
    removal: tree,
    decrements,
  });
  return written === undefined ? undefined : { ...written, model };
}

/**
 * Whether removing `owner`'s records may change the owner's own row: a hasMany of its own table
 * whose owner is its own parent, or might be (its key isn't loaded). In one statement Postgres
 * changes a row once, so the counter's change and the removal can't both land; such a removal
 * counts first. Should the row become its own parent after it was read, the removal still comes
 * first in the statement, and only the count is missed.
 */
function isOwnRecord(
  owner: Model,
  { target, targetAttributes, ownerAttributes }: ResolvedAssociation,
) {
  if (target.table !== modelOf(owner).table) return false;
  const ownerState = owner[state];
  const loaded = ownerState.attributes();
  if (!targetAttributes.every((name) => name in loaded)) return true;
  return targetAttributes.every(
    (name, index) => ownerState.read(name) === ownerState.read(ownerAttributes[index]!),
  );
}

/**
 * `Model.resetCounters(id, names, { touch })`: checks the names and `touch`, finds the record
 * (`RecordNotFound`, as `find`), then sets each named hasMany's counter caches to a COUNT of its
 * records, and any touched attributes, in one UPDATE, so each count is the one at the write.
 */
export async function resetCounters(
  model: QueryableClass,
  id: unknown,
  names: string | readonly string[],
  touch: unknown,
): Promise<void> {
  const counted = countersToReset(model, typeof names === "string" ? [names] : names);
  const touched = touchAssignments(model, touch, "resetCounters");
  const record: Model = await model.all().find(id as never);
  const { executor } = record[state];
  const sets: ColumnSet[] = [];
  for (const [attribute, association] of counted) {
    const rows = association.linkedTo(executor, association.keyOf(record))[queryOf];
    // A key that links no records counts none (#588): its query is `none()`.
    const select = rows.none ? noRecords : countOf(rows);
    sets.push({
      column: attributeFor(model, attribute).column,
      value: { kind: "subquery", select },
    });
  }
  for (const [name, now] of touched) {
    const attribute = attributeFor(model, name);
    sets.push({
      column: attribute.column,
      value: storedParam(attribute, now),
    });
  }
  const update = updateByKey(model, sets, record[state].storedKey);
  await runAlone(new Statement(executor, [update]));
}

/** A count of no records: 0. */
const noRecords = selectValue({ kind: "literal", value: 0 });

/**
 * The counters `names` reset, each by the hasMany whose records it counts, checked before anything
 * is read: each hasMany's records keep a counter cache, and it has no scope, whose rows wouldn't
 * be all a counter counts. Every counter on its key is reset, as a
 * bulk removal counts out of each; one named twice is set once, since a column takes one value.
 */
function countersToReset(
  model: ModelClass,
  names: readonly string[],
): Map<string, ResolvedAssociation> {
  if (names.length === 0) {
    throw new TypeError(`${model.name}.resetCounters needs at least one association`);
  }
  const reset = new Map<string, ResolvedAssociation>();
  for (const name of names) {
    const association = resolveAssociation(model, name);
    const counters = ownersCounters(association);
    const refuse = (why: string) => new TypeError(`${model.name}.resetCounters: "${name}" ${why}`);
    if (counters.length === 0) throw refuse(`has no counter cache on ${model.name}`);
    if (association.definition.scope !== undefined) {
      const counter = namedCounter(association) ?? counters[0]!;
      throw refuse(`has a scope, so it can't count ${counter.attribute}`);
    }
    for (const { attribute } of counters)
      if (!reset.has(attribute)) reset.set(attribute, association);
  }
  return reset;
}
