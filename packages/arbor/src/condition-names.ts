// The attributes `rewhere` and `unscope({ where })` name (#350, #837): the Model's own, and a joined association's under its name, as join paths (`"user.role"`), and which of a condition's are dropped.
import { associationOf, associationsOf } from "./association-fields.ts";
import { attributeName } from "./attribute-aliases.ts";
import { columnOf } from "./metadata.ts";
import type { AssociationName, AttributesOf, Model, ModelClass, TargetRecord } from "./model.ts";
import type { QueryDescription } from "./query.ts";
import { tablesOf } from "./query-tables.ts";
import {
  joinAt,
  requireAttributes,
  rootLevel,
  type Caller,
  type Level,
} from "./where-conditions.ts";

/**
 * What `unscope({ where })` takes: an attribute's name, an object of a joined association's
 * names under its name (`{ author: "role" }`), or a list of either.
 * @unnamed
 */
export type UnscopedNames<M> = UnscopedName<M> | readonly UnscopedName<M>[];

/** One of the names `unscope({ where })` takes. */
type UnscopedName<M> =
  | (keyof AttributesOf<M> & string)
  | ([AssociationName<M>] extends [never]
      ? never
      : { [K in AssociationName<M>]?: UnscopedNames<TargetRecord<M[K]>> });

/** The attributes `rewhere`'s conditions name, as join paths; an association's must be joined. */
export function rewhereNames(query: QueryDescription, conditions: object): string[] {
  return conditionNames(rootLevel(query), conditions, { root: query.model, method: "rewhere" });
}

/** The names under one level of `rewhere`'s conditions. */
function conditionNames(level: Level, conditions: object, caller: Caller): string[] {
  const associations = associationsOf(level.model);
  return Object.entries(conditions).flatMap(([name, value]) => {
    if (!associations.has(name)) return [pathOf(level.path, name)];
    const joined = joinAt(level, name, caller);
    requireAttributes(value, joined.path, caller);
    return conditionNames(joined, value, caller);
  });
}

/** The attributes `unscope({ where })` names, as join paths, each checked. */
export function unscopedNames(query: QueryDescription, given: unknown): string[] {
  return namesAt(rootLevel(query), given, { root: query.model, method: "unscope" });
}

/** The names `given` names at one level: an attribute, a list, or an object of associations'. */
function namesAt(level: Level, given: unknown, caller: Caller): string[] {
  if (typeof given === "string") {
    columnOf(level.model, given);
    return [pathOf(level.path, given)];
  }
  if (Array.isArray(given)) return given.flatMap((each) => namesAt(level, each, caller));
  if (typeof given !== "object" || given === null) {
    throw new TypeError(
      `${caller.root.name}.${caller.method}() takes attributes, an association's under its name; got ${String(given)}`,
    );
  }
  return Object.entries(given).flatMap(([name, value]) => {
    associationOf(level.model, name);
    return namesAt(joinAt(level, name, caller), value, caller);
  });
}

/** `name` on the join at `path`: `"user.role"`, or the name alone on the query's own Model. */
export function pathOf(path: string, name: string): string {
  return path === "" ? name : `${path}.${name}`;
}

/** Whether an attribute, by its join path (`"user.role"`), is one a rewrite drops. */
export type IsDropped = (name: string) => boolean;

/**
 * Tells whether a condition's attribute, by its join path, is one of `names`: an alias and its
 * attribute are one (#509), on the Model its join reads. A path the query doesn't join names
 * nothing it has.
 */
export function isDroppedIn(query: QueryDescription, names: readonly string[]): IsDropped {
  const models = new Map<string, ModelClass<Model>>([["", query.model]]);
  for (const { path, join } of tablesOf(query).joined) {
    if (path !== undefined) models.set(path, join.model);
  }
  const resolve = (name: string) => {
    const dot = name.lastIndexOf(".");
    const path = dot === -1 ? "" : name.slice(0, dot);
    const model = models.get(path);
    return model === undefined ? name : pathOf(path, attributeName(model, name.slice(dot + 1)));
  };
  const resolved = new Set(names.map(resolve));
  return (name: string) => resolved.has(resolve(name));
}
