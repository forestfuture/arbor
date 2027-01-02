// A Model's primary key: one attribute, or several that tell its rows apart together (#650). The value a record or a row has for it, the conditions that find a row by it, and the names and value of a link's key (#1011).
import { isRangeOrText } from "./query.ts";

/**
 * A Model's primary key: an attribute's name, or for a composite key, several in order.
 * @unnamed
 */
export type PrimaryKey = string | readonly string[];

/** What has a primary key: a Model. */
interface Keyed {
  readonly primaryKey: PrimaryKey;
}

/** The attributes of a Model's primary key, in order: one, unless it's composite. */
export function keyNames({ primaryKey }: Keyed): readonly string[] {
  return namesIn(primaryKey);
}

/** The attributes a key names, in order: a primary key's, or those an association links by (#1011). */
export function namesIn(key: PrimaryKey): readonly string[] {
  return typeof key === "string" ? [key] : key;
}

/** Whether two keys name the same attributes, in whatever order (#1011). */
export function isSameNames(one: PrimaryKey, other: PrimaryKey): boolean {
  const [names, others] = [namesIn(one), namesIn(other)];
  return names.length === others.length && names.every((name) => others.includes(name));
}

/**
 * A link's key, from the value of each attribute it links by (#1011): the value itself when it's
 * one, else a tuple of them, or null when any is null, since that links to nothing.
 */
export function linkKey(values: readonly unknown[]): unknown {
  if (values.length === 1) return values[0] ?? null;
  return values.some((value) => value === null || value === undefined) ? null : values;
}

/** Whether a Model's primary key spans several attributes. */
export function isComposite({ primaryKey }: Keyed): boolean {
  return typeof primaryKey !== "string";
}

/** `key`'s value for each of `keyNames`: a composite key is a tuple of them. */
export function keyValues(model: Keyed, key: unknown): readonly unknown[] {
  return isComposite(model) ? (key as readonly unknown[]) : [key];
}

/** A primary key's value, from what `read` gives for each of its attributes: a tuple for a composite key. */
export function keyFrom({ primaryKey }: Keyed, read: (name: string) => unknown): unknown {
  return typeof primaryKey === "string" ? read(primaryKey) : primaryKey.map(read);
}

/** The conditions that find the row whose primary key is `key`, one for each of its attributes. */
export function keyConditions(model: Keyed, key: unknown): Record<string, unknown> {
  const values = keyValues(model, key);
  return Object.fromEntries(keyNames(model).map((name, index) => [name, values[index]]));
}

/** The one attribute of a Model's primary key; a composite key is refused, naming `what` needs one. */
export function singleKeyOf({ primaryKey }: Keyed, what: string): string {
  if (typeof primaryKey === "string") return primaryKey;
  throw new TypeError(`${what} doesn't take a composite primary key (${primaryKey.join(", ")})`);
}

/**
 * Whether `given` is one of a Model's composite keys: a list of a value for each of its
 * attributes. A comparison such as `gt(0)` isn't a value, and would find other rows than one.
 */
export function isKeyTuple(model: Keyed, given: unknown): given is readonly unknown[] {
  return (
    Array.isArray(given) &&
    given.length === keyNames(model).length &&
    !given.some((part) => Array.isArray(part) || isRangeOrText(part))
  );
}

/** The composite keys a caller gave: one of them, or several. */
export interface GivenTuples {
  readonly isOne: boolean;
  readonly keys: readonly (readonly unknown[])[];
}

/**
 * The composite keys `args` give `method`, as `find` takes them: `[1, 2]` is one key, and
 * `[[1, 2], [1, 3]]`, or a key for each argument, several. Anything else is a `TypeError`, since
 * `1, 2` would otherwise read as two keys.
 */
export function givenTuples(
  model: Keyed & { readonly name: string },
  args: readonly unknown[],
  method: string,
): GivenTuples {
  const isTuple = (each: unknown) => isKeyTuple(model, each);
  const [only] = args;
  if (args.length === 1 && isTuple(only)) return { isOne: true, keys: [only] };
  const several = args.length === 1 ? only : args;
  if (Array.isArray(several) && several.every(isTuple)) return { isOne: false, keys: several };
  throw new TypeError(
    `${method}() takes ${model.name}'s primary key as a list of its values, [${keyNames(model).join(", ")}], or several of them`,
  );
}

/**
 * What a key is the same as another by, in a `Set` or a `Map`: itself, or a composite key's
 * values as JSON, which tells `1` from `"1"` and reads a date as its time.
 */
export function keyIdentity(key: unknown): unknown {
  return Array.isArray(key) ? JSON.stringify(key, withEveryNumber) : key;
}

/** A replacer that writes the numbers JSON has none for: a bigint, an integer past the safe ones, and an infinity. */
const withEveryNumber = (_name: string, value: unknown) => {
  if (typeof value === "bigint") return `${value}n`;
  return typeof value === "number" && !Number.isFinite(value) ? String(value) : value;
};

/** Whether two keys are the same: a composite key's, when each of their values is. */
export function isSameKey(one: unknown, other: unknown): boolean {
  return Object.is(keyIdentity(one), keyIdentity(other));
}

/** Whether `key` is set, each of a composite key's values: a record without one has no row yet. */
export function isWholeKey(model: Keyed, key: unknown): boolean {
  return keyValues(model, key).every((value) => value !== null && value !== undefined);
}
