// Counter caches (#61): a belongsTo's `counterCache` and a hasMany's, checked, each belongsTo's resolved to the counter it keeps on each target, and the change a loaded target takes once its count is written.
import { associationsOf } from "./association-fields.ts";
import type { AssociationDefinition } from "./associations.ts";
import { InvalidModel } from "./errors.ts";
import { pluralize } from "./inflections.ts";
import type { Model, ModelClass } from "./model.ts";
import { state } from "./record-state.ts";
import { isSameNames, namesIn } from "./primary-key.ts";
import {
  isOnDifferentDatabases,
  isOtherSide,
  linkOf,
  resolveAssociation,
  type ResolvedAssociation,
} from "./resolved-association.ts";
import { tableOwnerModelName } from "./table-names.ts";

/**
 * A belongsTo's `counterCache` in one shape: the attribute it names, if it names one, and
 * whether `size` reads it (not with `active: false`). Checked already, by `checkCounterValue`.
 */
function counterCacheOf({ counterCache }: AssociationDefinition): {
  attribute: string | undefined;
  isActive: boolean;
} {
  if (typeof counterCache === "object") {
    return { attribute: counterCache.attribute, isActive: counterCache.active !== false };
  }
  return { attribute: typeof counterCache === "string" ? counterCache : undefined, isActive: true };
}

/**
 * The counter a belongsTo's `counterCache` keeps on its target: the attribute it names, or
 * the owner's plural name + `Count` (`Reply` → `repliesCount`).
 */
function counterAttribute(owner: ModelClass, definition: AssociationDefinition): string {
  const named = counterCacheOf(definition).attribute;
  if (named !== undefined) return named;
  const plural = pluralize(tableOwnerModelName(owner));
  return `${plural.charAt(0).toLowerCase()}${plural.slice(1)}Count`;
}

/**
 * A counter cache is a belongsTo's, and names, or infers, an attribute of each Model it points at.
 */
export function checkCounterCache(
  label: string,
  owner: ModelClass,
  definition: AssociationDefinition,
  targets: readonly ModelClass[],
): void {
  const { counterCache, kind } = definition;
  if (counterCache === undefined) return;
  if (kind !== "belongsTo") return checkCollectionCounter(label, owner, definition, targets);
  checkCounterValue(label, counterCache, targets);
  // Its count is written in the record's batch, so it can't be on another database (#489).
  const elsewhere = targets.find((target) => isOnDifferentDatabases(owner, target));
  if (elsewhere !== undefined) {
    throw new InvalidModel(
      `${label} keeps a counter cache on another database, which it can't yet: ${owner.name} and ${elsewhere.name} must be on one`,
    );
  }
  const attribute = counterAttribute(owner, definition);
  const hint =
    counterCacheOf(definition).attribute !== undefined
      ? "check counterCache"
      : `counterCache: true infers it from ${owner.name}; declare it, or name another`;
  for (const target of targets) requireCounter(label, target, attribute, hint);
  refuseCountingTwice(label, owner, definition, { attribute, targets });
}

/**
 * Another belongsTo on the same foreign key can't keep the same attribute on a table this one
 * points at: each record would be counted in it twice.
 */
function refuseCountingTwice(
  label: string,
  owner: ModelClass,
  definition: AssociationDefinition,
  { attribute, targets }: { attribute: string; targets: readonly ModelClass[] },
): void {
  const tables = new Set(targets.map((target) => target.table));
  for (const [name, other] of associationsOf(owner)) {
    const isSameCounter =
      other !== definition &&
      other.kind === "belongsTo" &&
      other.counterCache !== undefined &&
      isSameNames(other.foreignKey, definition.foreignKey) &&
      counterAttribute(owner, other) === attribute &&
      (other.targets?.() ?? [other.target()]).some((target) => tables.has(target.table));
    if (isSameCounter) {
      throw new InvalidModel(
        `${label}: ${name} keeps "${attribute}" on ${targets[0]!.name} by ${namesIn(definition.foreignKey).join(", ")} too, so a record would count twice (name another counterCache)`,
      );
    }
  }
}

/** `target`'s `attribute` must be a plain number attribute (integer or real) to keep a count. */
function requireCounter(label: string, target: ModelClass, attribute: string, hint: string): void {
  const definition = target.attributeDefinitions.get(attribute);
  if (definition === undefined) {
    throw new InvalidModel(`${label}: ${target.name} has no attribute "${attribute}" (${hint})`);
  }
  const isNumber = definition.type === "integer" || definition.type === "real";
  if (!isNumber || definition.enum !== undefined || definition.customType !== undefined) {
    throw new InvalidModel(
      `${label}: ${target.name}'s "${attribute}" can't keep a count; counterCache takes an integer or real attribute`,
    );
  }
}

/**
 * A hasMany's `counterCache` names the counter a belongsTo of its records keeps on the owner, by
 * the same keys; a hasOne takes none. Read from the declarations, since the records' Model may not be ready yet.
 */
function checkCollectionCounter(
  label: string,
  owner: ModelClass,
  definition: AssociationDefinition,
  [target]: readonly ModelClass[],
): void {
  const { kind, counterCache, foreignKey } = definition;
  // A hasMany or hasOne has its one target (checked as a Model before this).
  const records = target!;
  if (kind !== "hasMany") {
    throw new InvalidModel(
      `${label}: a ${kind} takes no counterCache; declare it on ${records.name}'s belongsTo`,
    );
  }
  if (typeof counterCache !== "string") {
    throw new InvalidModel(`${label}: a hasMany's counterCache names the attribute it reads`);
  }
  const kept = [...associationsOf(records).values()].some(
    (each) =>
      each.kind === "belongsTo" &&
      each.counterCache !== undefined &&
      isSameNames(each.foreignKey, foreignKey) &&
      counterAttribute(records, each) === counterCache &&
      (each.targets?.() ?? [each.target()]).some(
        (pointed) =>
          (owner === pointed || owner.prototype instanceof pointed) &&
          isOtherSide(linkOf(each, records, pointed), linkOf(definition, owner, records)),
      ),
  );
  if (!kept) {
    throw new InvalidModel(
      `${label}: no belongsTo of ${records.name} keeps "${counterCache}" on ${owner.name} (check counterCache)`,
    );
  }
}

/** `counterCache` is `true`, an attribute's name, or `{ attribute, active: false }`. */
function checkCounterValue(label: string, counterCache: unknown, targets: readonly ModelClass[]) {
  if (counterCache === true || typeof counterCache === "string") return;
  if (typeof counterCache === "object" && counterCache !== null) {
    const { attribute, active, ...rest } = counterCache as Record<string, unknown>;
    if (active !== undefined && active !== false) {
      throw new InvalidModel(`${label}: counterCache's active takes false`);
    }
    const [unknown] = Object.keys(rest);
    if (unknown !== undefined) {
      throw new InvalidModel(
        `${label}: counterCache takes no "${unknown}"; use attribute or active`,
      );
    }
    if (attribute === undefined || typeof attribute === "string") return;
  }
  const names = targets.map((target) => target.name).join(" or ");
  throw new InvalidModel(
    `${label}: counterCache takes true, the name of ${names}'s attribute, or { attribute, active: false }`,
  );
}

/**
 * One belongsTo's counter cache on one Model: the target's attribute it keeps, and how records
 * link to it. A polymorphic belongsTo has one for each Model it lists, by the type naming it (#60).
 */
export interface CounterCache {
  /** The belongsTo's name. */
  name: string;
  /** The owner's attributes of its foreign key. */
  foreignKeyNames: readonly string[];
  target: ModelClass;
  /** The target's attribute holding the count. */
  attribute: string;
  /** The target's attributes of the key it points at, in the order of `foreignKeyNames`. */
  targetKeyNames: readonly string[];
  /** A polymorphic belongsTo's type attribute, and the name it holds for this target. */
  type: { attribute: string; value: string } | undefined;
  /** Whether `size` reads it: not while it's declared `active: false`. */
  isActive: boolean;
  /** The belongsTo to this target (a polymorphic one's branch), which links a record's key. */
  link: ResolvedAssociation;
}

/** The counter caches a Model's records keep: each belongsTo's declaring one, on each target. */
export function countersOf(owner: ModelClass): CounterCache[] {
  return [...associationsOf(owner)].flatMap(([name, definition]) => {
    if (definition.kind !== "belongsTo" || definition.counterCache === undefined) return [];
    const attribute = counterAttribute(owner, definition);
    const { isActive } = counterCacheOf(definition);
    return resolveAssociation(owner, name).branches.map((link) => ({
      name,
      foreignKeyNames: link.ownerAttributes,
      target: link.target,
      attribute,
      targetKeyNames: link.targetAttributes,
      type: link.type,
      isActive,
      link,
    }));
  });
}

/**
 * A record whose counter the database changed by `by` takes the change, as stored: the
 * attribute, if loaded, changes by `by` and has no unsaved change.
 */
export function addToCount(record: Model, attribute: string, by: number): void {
  const recordState = record[state];
  if (recordState.isDestroyed || !(attribute in recordState.attributes())) return;
  const count = recordState.read(attribute);
  // As stored, so a read-only count still takes it (#358).
  recordState.takeStored(attribute, (typeof count === "number" ? count : 0) + by);
}
