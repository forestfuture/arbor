// What can't be done with an encrypted attribute (#651), refused rather than left to match nothing: ciphertext has no order and no text to match, and, encrypted differently each time, no equal values.
import { ancestors } from "./ancestors.ts";
import { type Attribute, attributeFor } from "./attribute.ts";
import { Comparison } from "./comparisons.ts";
import { type EncryptedOptions, encryptionModeOf } from "./encrypted-attributes.ts";
import type { EncryptionMode } from "./encryption-cipher.ts";
import { InvalidModel } from "./errors.ts";
import { columnOf } from "./metadata.ts";
import type { ModelClass } from "./model.ts";
import type { QueryDescription } from "./query.ts";
import { ColumnValue, type SafeSql } from "./sql.ts";
import { TextMatch } from "./text-matches.ts";
import type { UniquenessOptions } from "./validations.ts";

const DIFFERENT_EACH_TIME =
  "which is encrypted differently each time; declare it encrypted: { deterministic: true }, and call encrypt() on the rows it has";

/** Refuses a condition an encrypted attribute's ciphertext can't answer: all but a value, a list or null. */
export function refuseEncryptedCondition(
  model: ModelClass,
  name: string,
  condition: unknown,
  method: string,
): void {
  const { encryptionMode } = attributeFor(model, name);
  if (encryptionMode === undefined) return;
  if (condition instanceof Comparison) throw unordered(method, "compare", name);
  if (condition instanceof TextMatch) {
    throw new TypeError(`${method}() can't match text in "${name}", an encrypted attribute`);
  }
  const values: readonly unknown[] = Array.isArray(condition) ? condition : [condition];
  if (encryptionMode === "random" && values.some((value) => value !== null)) {
    throw unmatchable(method, name);
  }
}

/** Refuses a condition's fragment that compares a value with ciphertext that's different each time. */
export function refuseEncryptedValues(model: ModelClass, fragment: SafeSql, method: string): void {
  for (const value of fragment.values) {
    if (!(value instanceof ColumnValue) || value.assigned === null) continue;
    if (attributeFor(model, value.attribute).encryptionMode === "random") {
      throw unmatchable(method, value.attribute);
    }
  }
}

/** Refuses ordering by an encrypted attribute, or finding its extremes. */
export function refuseEncryptedOrder(
  model: ModelClass,
  name: string,
  method: string,
  verb: "order by" | "compare" = "order by",
): void {
  if (attributeFor(model, name).encryptionMode !== undefined) throw unordered(method, verb, name);
}

/** Refuses a `uniqueBy` no row could clash on. */
export function refuseRandomMatch(model: ModelClass, name: string, method: string): void {
  if (attributeFor(model, name).encryptionMode === "random") throw unmatchable(method, name);
}

/** Refuses grouping by an attribute whose equal values are encrypted differently. */
export function refuseRandomGroup(model: ModelClass, name: string): void {
  if (attributeFor(model, name).encryptionMode !== "random") return;
  throw new TypeError(`group() can't group by "${name}", ${DIFFERENT_EACH_TIME}`);
}

/** A value a query lists: its attribute, and the path of the join whose table holds it ("" for own). */
export interface Selected {
  readonly attribute: Attribute;
  readonly path: string;
  readonly isPrimaryKey: boolean;
}

/** `model`'s attribute `name`, listed from the table at `path`. */
export function selectedOf(model: ModelClass, name: string, path = ""): Selected {
  const attribute = attributeFor(model, name);
  return { attribute, path, isPrimaryKey: attribute.name === model.primaryKey };
}

/**
 * Refuses `distinct()` over `selected`, when one is encrypted differently each time. Beside its
 * own table's primary key it's allowed: equal keys mean the same row, and so the same ciphertext.
 */
export function refuseRandomDistinct(
  { distinct }: QueryDescription,
  selected: readonly Selected[],
): void {
  if (distinct !== true) return;
  const keyed = selected.filter(({ isPrimaryKey }) => isPrimaryKey).map(({ path }) => path);
  const random = selected.find(
    ({ attribute, path }) => attribute.encryptionMode === "random" && !keyed.includes(path),
  )?.attribute;
  if (random === undefined) return;
  throw new TypeError(`distinct() can't compare "${random.name}", ${DIFFERENT_EACH_TIME}`);
}

/**
 * Refuses `encrypted` in a `static attributes` the Model doesn't read: a subclass's, one beside
 * `Model.define`, or a base class's that the Model's own replaces without saying
 * `encrypted: false`. Ignored, it would leave the attribute stored as plain text.
 */
export function refuseIgnoredEncryption(model: ModelClass): void {
  for (const each of ancestors(model) as ModelClass[]) {
    if (!Object.hasOwn(each, "attributes")) continue;
    for (const [name, override] of Object.entries(each.attributes ?? {})) {
      if (!isIgnored(model, { name, override })) continue;
      throw new InvalidModel(
        `${each.name}'s static attributes declare "${name}" encrypted, but ${model.name} doesn't read them: a subclass has its parent's attributes, Model.define the ones it's given, and a Model's own replace its base class's; declare it there`,
      );
    }
  }
}

/** Whether `override` declares `model`'s attribute encrypted in a way it isn't. */
function isIgnored(
  model: ModelClass,
  { name, override }: { name: string; override: unknown },
): boolean {
  const declared = declaredMode(override);
  const definition = model.attributeDefinitions.get(name);
  if (declared === undefined || definition === undefined) return false;
  const mode = encryptionModeOf(definition.encrypted);
  if (mode === declared) return false;
  const nearest = model.attributes?.[name];
  // Nearer attributes may encrypt it another way, or say it isn't encrypted.
  return nearest === override || (mode === undefined && !isEncryptionNamed(nearest));
}

/** How an override declares its attribute encrypted, or undefined when it doesn't. */
function declaredMode(override: unknown): EncryptionMode | undefined {
  return isEncryptionNamed(override) ? encryptionModeOf(override.encrypted) : undefined;
}

/** Whether an override says whether its attribute is encrypted. */
function isEncryptionNamed(
  override: unknown,
): override is { encrypted: boolean | EncryptedOptions | undefined } {
  return typeof override === "object" && override !== null && "encrypted" in override;
}

/** Refuses an encrypted attribute as a key: one links or finds rows by its stored value. */
export function refuseEncryptedKey(model: ModelClass, name: string, what: string): void {
  if (columnOf(model, name).encrypted === undefined) return;
  throw new InvalidModel(`${what} is encrypted, and a key can't be`);
}

/** Refuses a uniqueness rule whose query couldn't find the rows it looks for. */
export function refuseEncryptedUniqueness(
  model: ModelClass,
  name: string,
  { scope = [], caseSensitive = true }: UniquenessOptions,
): void {
  const random = [name, ...scope].find(
    (each) => attributeFor(model, each).encryptionMode === "random",
  );
  if (random !== undefined) {
    throw new InvalidModel(
      `${model.name} can't validate uniqueness by "${random}", ${DIFFERENT_EACH_TIME}`,
    );
  }
  if (!caseSensitive && attributeFor(model, name).encryptionMode !== undefined) {
    throw new InvalidModel(
      `${model.name} can't validate uniqueness of "${name}" ignoring case, since it's encrypted; lowercase it with normalizes instead`,
    );
  }
}

function unmatchable(method: string, name: string): TypeError {
  return new TypeError(`${method}() can't match "${name}", ${DIFFERENT_EACH_TIME}, or match null`);
}

function unordered(method: string, verb: string, name: string): TypeError {
  return new TypeError(`${method}() can't ${verb} "${name}", an encrypted attribute`);
}
