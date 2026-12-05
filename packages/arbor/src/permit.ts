// `permit` and `require`: keep only the named attributes from untrusted input, each cast (#82, #634).
import { attributeFor, withArticle } from "./attribute.ts";
import { isBlank } from "./blank.ts";
import { ParameterMissing } from "./errors.ts";
import { attributeOf } from "./metadata.ts";
import type { AttributesOf, ModelClass } from "./model.ts";

/**
 * What `permit` returns: the named attributes, each optional, as their types.
 * @unnamed
 */
export type Permitted<C extends ModelClass, K extends string> = Partial<
  Pick<AttributesOf<InstanceType<C>>, K & keyof AttributesOf<InstanceType<C>>>
>;

/**
 * What `require` returns: the named attributes, each present and not null, as their types.
 * @unnamed
 */
export type RequiredAttributes<C extends ModelClass, K extends string> = {
  [N in K & keyof AttributesOf<InstanceType<C>>]: NonNullable<AttributesOf<InstanceType<C>>[N]>;
};

/**
 * The named attributes of untrusted `input`, as `permitted` gives them, each required (#634):
 * one that's absent, null or blank (`isBlank`, as `presence` reads it) throws
 * `ParameterMissing`, before any value is cast, so an empty form field is missing rather than
 * uncastable. A value its type casts to null is missing too, so the result never holds a null.
 */
export function required(
  model: ModelClass,
  input: unknown,
  names: readonly string[],
): Record<string, unknown> {
  if (names.length === 0) {
    throw new TypeError(`${model.name}.require() needs the name of an attribute to require`);
  }
  const given = readInput(model, input, names, "require");
  refuseMissing(model, [...new Set(names)], (name) => !given.has(name) || isBlank(given.get(name)));
  const cast = castNamed(model, given, names);
  refuseMissing(model, Object.keys(cast), (name) => cast[name] === null);
  return cast;
}

/** Throws `ParameterMissing` for the names `isMissing` picks, when it picks any. */
function refuseMissing(
  model: ModelClass,
  names: readonly string[],
  isMissing: (name: string) => boolean,
): void {
  const missing = names.filter(isMissing);
  if (missing.length > 0) throw new ParameterMissing(model, missing);
}

/**
 * The named attributes of untrusted `input`: every other key is
 * dropped, so it never reaches a record (#82). Each value is cast as assigning it would be
 * (#81), so the result is what its type says even before it's assigned.
 */
export function permitted(
  model: ModelClass,
  input: unknown,
  names: readonly string[],
): Record<string, unknown> {
  const given = readInput(model, input, names, "permit");
  return castNamed(
    model,
    given,
    names.filter((name) => given.has(name)),
  );
}

/** The input's values by key, once each name is checked to be an attribute. */
function readInput(
  model: ModelClass,
  input: unknown,
  names: readonly string[],
  method: "permit" | "require",
): Map<string, unknown> {
  for (const name of names) attributeOf(model, name);
  return givenValues(model, input, method);
}

/** Each named value, cast. */
function castNamed(
  model: ModelClass,
  given: ReadonlyMap<string, unknown>,
  names: readonly string[],
): Record<string, unknown> {
  return Object.fromEntries(names.map((name) => [name, castGiven(model, name, given.get(name))]));
}

/**
 * A value `permit` or `require` takes, cast. A file (from a form) is refused: its bytes are read asynchronously,
 * which casting can't wait for, and only a binary attribute holds bytes (#20).
 */
function castGiven(model: ModelClass, name: string, value: unknown): unknown {
  if (value instanceof Blob) throw fileRefusal(model, name);
  return attributeFor(model, name).cast(value);
}

function fileRefusal(model: ModelClass, name: string): TypeError {
  const { type } = attributeOf(model, name);
  return new TypeError(
    type === "binary"
      ? `${model.name}: "${name}" is a file; assign its bytes: new Uint8Array(await file.arrayBuffer())`
      : `${model.name}: "${name}" is a file, which ${withArticle(type)} attribute can't hold`,
  );
}

/**
 * Each key of `input` and its value: a plain object's own keys, so `__proto__` never counts,
 * or a form's or query string's, where a repeated key takes its last value.
 */
function givenValues(
  model: ModelClass,
  input: unknown,
  method: "permit" | "require",
): Map<string, unknown> {
  if (input instanceof FormData || input instanceof URLSearchParams) {
    return new Map<string, unknown>(input);
  }
  if (!isPlainObject(input)) {
    throw new TypeError(`${model.name}.${method}() takes an object, FormData or URLSearchParams`);
  }
  return new Map(Object.entries(input));
}

/** An object literal or parsed JSON: not an array, a `Map`, a `Date` or a class's instance. */
export function isPlainObject(input: unknown): input is object {
  if (typeof input !== "object" || input === null) return false;
  const prototype: unknown = Object.getPrototypeOf(input);
  return prototype === Object.prototype || prototype === null;
}
