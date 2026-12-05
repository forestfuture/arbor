// Counters (#351): adding to number attributes in the row, `SET x = COALESCE(x, 0) + n`, built as counter nodes of the SQL tree, for `updateCounters` and a record's `incrementColumn`; the amounts they add; the timestamps their `touch` option sets (#61), which a record's `touch()` and a Relation's `touchAll` set too (#50); and refusing an attribute of the wrong type, for them and for `toggle`.
import type { DatetimeAttributeKey, NumberAttributeKey } from "./attribute-writes.ts";
import type { Assignment } from "./compiler.ts";
import { attributeOf, columnOf } from "./metadata.ts";
import type { ModelClass } from "./model.ts";
import { attributeFor } from "./attribute.ts";
import { type ColumnSet, type Expr, param } from "./sql/tree.ts";

/**
 * What `updateCounters` adds to each number attribute: `{ viewCount: 1 }`.
 * @unnamed
 */
export type Counters<R> = { [K in NumberAttributeKey<R>]?: number };

/**
 * What a counter's write also sets to now (#61): `true` for `updatedAt`, or
 * a datetime attribute's name, or several, set with `updatedAt`.
 * @unnamed
 */
type Touch<R> = true | DatetimeAttributeKey<R> | readonly DatetimeAttributeKey<R>[];

/** What the counter writes take besides their counters: `touch`. */
export interface CounterOptions<R> {
  touch?: Touch<R>;
}

/** A counter write's timestamps: its `touch` option, or the assignments it already made. */
interface CounterTouch {
  touch?: unknown;
  touched?: readonly Assignment[];
}

/**
 * What `touch` sets, each to `now`: `updatedAt` when the Model has it, and those named, each a
 * datetime attribute (a `TypeError` naming `method` otherwise).
 */
export function touchAssignments(
  model: ModelClass,
  touch: unknown,
  method: string,
  now = new Date(),
): Assignment[] {
  if (touch === undefined || touch === false) return [];
  const named = touch === true ? [] : Array.isArray(touch) ? touch : [touch];
  const updatedAt = model.attributeDefinitions.get("updatedAt")?.type === "datetime";
  const names = [...new Set([...(updatedAt ? ["updatedAt"] : []), ...named.map(String)])];
  return names.map((name): Assignment => {
    if (columnOf(model, name).type !== "datetime") {
      throw new TypeError(
        `${model.name}.${method}: touch takes datetime attributes; ${name} isn't one`,
      );
    }
    return [name, now];
  });
}

/**
 * What a counter write sets: each counter's column to its value plus an amount, then timestamps.
 * Checked when it's built, so a write takes it as it is.
 */
export class CounterSets {
  readonly sets: readonly ColumnSet[];

  constructor(sets: readonly ColumnSet[]) {
    this.sets = sets;
  }
}

/**
 * `x = COALESCE(x, 0) + ?, …` for each counter, so a NULL counts as zero and concurrent writes
 * all count, then the timestamps `touch` sets (or those already `touched`). `{}`, an attribute
 * that isn't a number, or an amount that isn't one, is a `TypeError`; every name and amount is
 * checked before any value is cast.
 */
export function counterSets(
  model: ModelClass,
  counters: Readonly<Record<string, unknown>>,
  method: string,
  { touch, touched }: CounterTouch = {},
): CounterSets {
  const entries = Object.entries(counters);
  if (entries.length === 0) throw new TypeError(`${method} needs at least one counter`);
  const checked = entries.map(([name, by]): Assignment => {
    columnOf(model, name); // a counter is written in SQL, so it needs a column (#356)
    requireAttributeType(model, name, method, "integer", "real");
    return [name, amount(by, method)];
  });
  const stamps = touched ?? touchAssignments(model, touch, method);
  const counted = checked.map(([name, by]): ColumnSet => {
    const { column } = attributeFor(model, name);
    return {
      column,
      value: { kind: "counter", column, change: "+", by: boundAs(model, name, by) },
    };
  });
  const stamped = stamps.map(([name, now]): ColumnSet => {
    return { column: attributeFor(model, name).column, value: boundAs(model, name, now) };
  });
  return new CounterSets([...counted, ...stamped]);
}

/** `value` bound as `name`'s, normalized as an assigned value is (#354). */
function boundAs(model: ModelClass, name: string, value: unknown): Expr {
  const attribute = attributeFor(model, name);
  return param(attribute.boundCell(attribute.storeNormalized(value)));
}

/**
 * An amount to add, refused with a `TypeError` unless it's a finite number, as untyped code
 * could pass a string from a form (`"5"`, which `+` would join) or `null`.
 */
export function amount(by: unknown, method: string): number {
  if (typeof by !== "number" || !Number.isFinite(by)) {
    throw new TypeError(`${method} adds a finite number; got ${String(by)}`);
  }
  return by;
}

/**
 * Refuses an attribute whose type isn't one of `types` (an enum or a custom type isn't), with a
 * `TypeError` naming the Model and attribute, since the compiler can't catch every caller.
 */
export function requireAttributeType(
  model: ModelClass,
  name: string,
  method: string,
  ...types: string[]
): void {
  const definition = attributeOf(model, name);
  const isPlain = definition.enum === undefined && definition.customType === undefined;
  if (!isPlain || !types.includes(definition.type)) {
    throw new TypeError(
      `${model.name}.${method}("${name}") takes ${types.join(" or ")} attributes; ` +
        `${name} isn't one`,
    );
  }
}
