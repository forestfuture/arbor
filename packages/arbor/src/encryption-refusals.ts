// What can't be done with an encrypted attribute (#651), refused rather than left to match nothing: ciphertext has no order and no text to match, and, encrypted differently each time, no equal values.
import { ancestors } from "./ancestors.ts";
import { type Attribute, attributeFor } from "./attribute.ts";
import { Comparison } from "./comparisons.ts";
import {
  type EncryptedOptions,
  encryptionContextsOf,
  encryptionModeOf,
} from "./encrypted-attributes.ts";
import { InvalidModel } from "./errors.ts";
import { attributeOwnerOf } from "./generated-model.ts";
import { columnOf } from "./metadata.ts";
import type { ModelClass } from "./model.ts";
import { keyNames } from "./primary-key.ts";
import type { QueryDescription } from "./query.ts";
import { ColumnValue, type SafeSql } from "./sql.ts";
import { TextMatch } from "./text-matches.ts";
import type { SpecOverride } from "./spec-keys.ts";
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

/** A value a query lists: its Model and attribute, and the path of the join whose table holds it ("" for own). */
export interface Selected {
  readonly model: ModelClass;
  readonly attribute: Attribute;
  readonly path: string;
}

/** `model`'s attribute `name`, listed from the table at `path`. */
export function selectedOf(model: ModelClass, name: string, path = ""): Selected {
  return { model, attribute: attributeFor(model, name), path };
}

/**
 * Refuses `distinct()` over `selected`, when one is encrypted differently each time. Beside its
 * own table's whole primary key it's allowed: equal keys mean the same row, and so the same ciphertext.
 */
export function refuseRandomDistinct(
  { distinct }: QueryDescription,
  selected: readonly Selected[],
): void {
  if (distinct !== true) return;
  const isListed = (name: string, at: string) =>
    selected.some(({ attribute, path }) => attribute.name === name && path === at);
  const random = selected.find(
    ({ model, attribute, path }) =>
      attribute.encryptionMode === "random" &&
      !keyNames(model).every((name) => isListed(name, path)),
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
  const chain = ancestors(model) as ModelClass[];
  const owner = attributeOwnerOf(model) as ModelClass;
  for (const [index, each] of chain.entries()) {
    if (!Object.hasOwn(each, "attributes")) continue;
    for (const [name, override] of Object.entries(each.attributes ?? {})) {
      const isBelowOwner = index < chain.indexOf(owner);
      if (!isIgnored(owner, { name, override, isBelowOwner })) continue;
      throw new InvalidModel(
        `${each.name}'s static attributes declare "${name}" encrypted, but ${model.name} doesn't read them: a subclass has its parent's attributes, Model.define the ones it's given, and a Model's own replace its base class's; declare it there`,
      );
    }
  }
}

/** One of a class's `static attributes`, and whether that class is below the one whose are read. */
interface DeclaredOverride {
  readonly name: string;
  readonly override: unknown;
  readonly isBelowOwner: boolean;
}

/** Whether an override declares an attribute encrypted in a way it isn't on `owner`, whose are read. */
function isIgnored(owner: ModelClass, { name, override, isBelowOwner }: DeclaredOverride): boolean {
  const asked = encryptedOf(override);
  if (asked === undefined) return false;
  const definition = owner.attributeDefinitions.get(name);
  if (isBelowOwner) return !isSameEncryption(asked, definition?.encrypted);
  // The owner's replace a base class's, and may encrypt it another way, or say it isn't.
  if (definition === undefined || definition.encrypted !== undefined) return false;
  return (owner.attributes?.[name] as SpecOverride | undefined)?.encrypted !== false;
}

/** The `encrypted` an override asks for, or undefined when it doesn't ask for any. */
function encryptedOf(override: unknown): true | EncryptedOptions | undefined {
  if (typeof override !== "object" || override === null) return undefined;
  const { encrypted } = override as { encrypted?: boolean | EncryptedOptions | null };
  return encrypted === false || encrypted === null ? undefined : encrypted;
}

/** Whether two declarations encrypt an attribute the same way, and read the same cells. */
function isSameEncryption(
  one: true | EncryptedOptions,
  other: boolean | EncryptedOptions | undefined,
): boolean {
  if (other === undefined || other === false) return false;
  const settled = (each: true | EncryptedOptions) =>
    JSON.stringify([
      encryptionModeOf(each),
      each !== true && each.allowUnencrypted === true,
      encryptionContextsOf(each),
    ]);
  return settled(one) === settled(other);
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
