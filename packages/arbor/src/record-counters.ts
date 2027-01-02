// A record's own counter changes (#61): the statements that keep each counter cache its belongsTos declare up to date, written around its insert, update or delete in the same atomic batch, and which of its loaded targets take the change once it's written.
import { attributeFor, noMatch } from "./attribute.ts";
import { type Compiled, keyHolds, linkedKeyOf, textOf } from "./compiler.ts";
import { columnHolds } from "./condition-values.ts";
import { addToCount, countersOf, type CounterCache } from "./counter-caches.ts";
import { changeBy, compileCountersChange, keyed, typeCondition } from "./counter-sql.ts";
import { isDestroyedThrough } from "./destroyed-through.ts";
import type { StatementResult } from "./driver.ts";
import { isMixedType } from "./linked-keys.ts";
import { linkKey } from "./primary-key.ts";
import { Model, modelOf, type ModelClass } from "./model.ts";
import { state } from "./record-state.ts";
import { type Expr, type Predicate, selectValue } from "./sql/tree.ts";

/** What a record's write does to its counter caches: its insert, update or destroy. */
export function counterChanges(
  record: Model,
  cause: "insert" | "update" | "destroy",
): CounterChanges {
  if (cause === "insert") return countersOnInsert(record);
  if (cause === "update") return countersOnUpdate(record);
  // A record that was never saved has no row to delete.
  return record[state].isNew ? noChanges : countersOnDestroy(record);
}

/**
 * Whether the type a record holds, as `typeIn` reads it, names `counter`'s target: always, for
 * a belongsTo that isn't polymorphic.
 */
function isTypeOfTarget(counter: CounterCache, typeIn: (attribute: string) => unknown): boolean {
  return counter.type === undefined || typeIn(counter.type.attribute) === counter.type.value;
}

/**
 * What a write does to its record's counter caches: statements sent around its own, and what its
 * loaded targets take on once the batch is written.
 */
export interface CounterChanges {
  /**
   * The record's own statements (its write, and any guard sent with it, #357), with the counters'
   * statements before and after them.
   */
  around(own: readonly Compiled[]): Compiled[];
  /**
   * Once the batch is written, with the results of `around`'s statements: if the record's own
   * statement changed its row, each loaded target takes the change. A statement that affected no
   * row changes nothing.
   */
  commit(results: readonly StatementResult[]): void;
}

/** A write's counter changes: `before` and `after` its own statement, then `by` on `loaded`. */
function changesAround(
  record: Model,
  [before, after]: [Compiled[], Compiled[]],
  loaded: readonly CounterCache[],
  by: number,
): CounterChanges {
  return {
    around: (own) => [...before, ...own, ...after],
    commit(results) {
      if ((results[before.length]?.rowsAffected ?? 0) > 0) countLoaded(record, loaded, by);
    },
  };
}

/**
 * The record's foreign key as its counter's target holds it: a uuid only in its one form, as the
 * stored row's link compares it when the record is counted out (#588), and a Unix time as its
 * integer (#592). Null for none, and `noMatch` for one no target can hold.
 */
function targetsKey(record: Model, { link }: CounterCache): unknown {
  return link.asTargetKey(link.heldBy(record));
}

/** A write that changes no counter. */
const noChanges: CounterChanges = { around: (own) => [...own], commit: () => {} };

/** Counting a new record in: each counter cache whose key is set, on its target by that key. */
function countersOnInsert(record: Model): CounterChanges {
  const recordState = record[state];
  const counted = countersOf(modelOf(record)).filter((counter) => {
    const key = targetsKey(record, counter);
    return (
      key !== null && key !== noMatch && isTypeOfTarget(counter, (name) => recordState.read(name))
    );
  });
  const after = counted.map((counter) => {
    const key = keyed(counter, targetsKey(record, counter));
    return compileCountersChange([counter], changeBy(counter, 1), key);
  });
  return changesAround(record, [[], after], counted, 1);
}

/**
 * Counting a record out, before its row is deleted: each finds its target through the stored
 * row, so a row already gone counts nothing, and a key changed in the database since the record
 * was read counts out the target it has now.
 */
function countersOnDestroy(record: Model): CounterChanges {
  const recordState = record[state];
  const counted = countersOf(modelOf(record)).filter(
    (counter) =>
      !isDestroyedThrough(record, counter.foreignKeyNames) &&
      isTypeOfTarget(counter, (name) => recordState.valueInDatabase(name)),
  );
  const before = counted.map((counter) => changeThroughRow(record, counter, -1, "before"));
  return changesAround(record, [before, []], counted, -1);
}

/**
 * Moving a record's count when its foreign key, or a polymorphic belongsTo's type, changes: out
 * of the target its stored row points at before the UPDATE, and into the one it points at after
 * it, so a row that isn't there counts nothing. A loaded new target counts it in memory.
 */
function countersOnUpdate(record: Model): CounterChanges {
  const recordState = record[state];
  const moved = countersOf(modelOf(record)).filter(({ foreignKeyNames, type }) =>
    [...foreignKeyNames, type?.attribute].some(
      (name) => name !== undefined && recordState.isAttributeChanged(name),
    ),
  );
  const from = moved.filter((counter) =>
    isTypeOfTarget(counter, (name) => recordState.valueInDatabase(name)),
  );
  const to = moved.filter((counter) => isTypeOfTarget(counter, (name) => recordState.read(name)));
  const before = from.map((counter) => changeThroughRow(record, counter, -1, "before"));
  const after = to.map((counter) => changeThroughRow(record, counter, 1, "after"));
  return changesAround(record, [before, after], to, 1);
}

/** Each counter's target the record has loaded for its key takes the change, as stored. */
function countLoaded(record: Model, counters: readonly CounterCache[], by: number): void {
  for (const { name, attribute } of counters) {
    const target = record[state].associations.get(name)?.value;
    if (target instanceof Model) addToCount(target, attribute, by);
  }
}

/**
 * `counter`'s change by `by` on the target the record's row points at, found by the row's key
 * `before` its write, or `after` it (its key as the record holds it, should the write change it).
 * Over a mixed-type link (#596), the row's key and the target's are compared as text, unless the
 * record has its foreign key loaded, which then names the target itself.
 */
function changeThroughRow(
  record: Model,
  counter: CounterCache,
  by: number,
  when: "before" | "after",
): Compiled {
  const owner = modelOf(record);
  const recordState = record[state];
  const rowKey = when === "before" ? recordState.storedKey : recordState.keyToStore;
  const row = [...keyHolds(owner, rowKey), ...typeConditions(owner, counter)];
  const loaded = recordState.attributes();
  if (counter.link.isMixedType && counter.foreignKeyNames.every((name) => name in loaded)) {
    return changeByOwnKey(record, counter, by, { when, row });
  }
  const asTextKeys: string[] = [];
  const rowsKey = counter.foreignKeyNames.map((name, index): Expr => {
    const attribute = attributeFor(owner, name);
    const key = { column: { kind: "column", column: attribute.column } as const, attribute };
    const targetKey = attributeFor(counter.target, counter.targetKeyNames[index]!);
    const isText = isMixedType(attribute, targetKey);
    if (isText) asTextKeys.push(targetKey.name);
    const selected = isText ? textOf(key) : linkedKeyOf(key, targetKey);
    return { kind: "subquery", select: selectValue(selected, { from: owner.table, where: row }) };
  });
  return compileCountersChange([counter], changeBy(counter, by), rowsKey, { asTextKeys });
}

/**
 * `changeThroughRow` over a mixed-type link (#596), by the foreign key the record last saved
 * `before` its write, or holds `after` it, cast as the link compares it, so the target's key
 * keeps its index. Only while the record's `row` is there with that key, so a row already gone,
 * or one whose key another request changed, counts nothing.
 */
function changeByOwnKey(
  record: Model,
  counter: CounterCache,
  by: number,
  { when, row }: { when: "before" | "after"; row: readonly Predicate[] },
): Compiled {
  const recordState = record[state];
  const values = counter.foreignKeyNames.map((name) =>
    when === "before" ? recordState.valueInDatabase(name) : recordState.read(name),
  );
  const key = counter.link.asTargetKey(linkKey(values));
  const change = changeBy(counter, by);
  if (key === null || key === noMatch) {
    const none = counter.targetKeyNames.map(() => nowhere);
    return compileCountersChange([counter], change, none);
  }
  const owner = modelOf(record);
  const held = counter.foreignKeyNames.map((name, index) => {
    const foreignKey = attributeFor(owner, name);
    return columnHolds(foreignKey, foreignKey.store(values[index]));
  });
  const withKey = [...row, ...held];
  const one = { kind: "literal", value: 1 } as const;
  const select = selectValue(one, { from: owner.table, where: withKey });
  const rowExists = { kind: "exists", select } as const;
  return compileCountersChange([counter], change, keyed(counter, key), { rowExists });
}

/** A key no target has: the change counts nothing. */
const nowhere: Expr = { kind: "literal", value: null };

/** A polymorphic counter's type condition; none otherwise. */
function typeConditions(owner: ModelClass, counter: CounterCache): Predicate[] {
  return counter.type === undefined ? [] : [typeCondition(owner, counter.type)];
}
