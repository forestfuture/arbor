// Filtered attributes: values hidden from `onQuery` listeners and error messages (#83); and a bound value as a database takes it, a datetime in the form its driver names (#697, #786).
import { DatetimeCell, datetimeText, type DatetimeText } from "./datetime-text.ts";
import { attributeName } from "./attribute-aliases.ts";
import type { ModelClass } from "./model.ts";
import { isComposite, keyNames, keyValues } from "./primary-key.ts";
import { underscore } from "./naming.ts";
import { secretAttributeNames } from "./secure-passwords.ts";

/** What a listener sees in place of a filtered attribute's value (#83). */
export const FILTERED = "[FILTERED]";

/**
 * An entry of `filterAttributes`: a string the attribute's snake_case name contains, lowercased
 * or read in snake_case (`"apiKey"` as `api_key`), or a RegExp the attribute or its snake_case
 * name matches.
 */
export type FilterAttribute = string | RegExp;

/**
 * The default filter list, of common secret and personal names: an attribute whose snake_case name
 * holds one of these, in any case, is filtered (`passwordDigest`, `apiKey`, `resetToken`, `email`).
 */
export const defaultFilterAttributes: readonly FilterAttribute[] = [
  "passw",
  "email",
  "secret",
  "token",
  "_key",
  "crypt",
  "salt",
  "certificate",
  "otp",
  "ssn",
  "cvv",
  "cvc",
];

/**
 * Whether an attribute's values are hidden from listeners: a secure password's, a secure token's
 * (#355) or an encrypted attribute's (#651) always; any other when its snake_case name, or an alias's,
 * holds a string entry lowercased, or read in snake_case (`"apiKey"` as `api_key`, #397), or a
 * RegExp entry matches the name or its snake_case form.
 */
export function isFiltered(model: ModelClass, given: string): boolean {
  const answers = answersFor(model);
  let answer = answers.get(given);
  if (answer === undefined) {
    answer = hasFilteredName(model, given);
    answers.set(given, answer);
  }
  return answer;
}

/**
 * What `isFiltered` answered for each of a Model's names, since every bound value asks (#972), with
 * what it answered from. A Model may be given another filter list, or its list changed in place, and
 * a generated Model used in its own class body gets its definitions and aliases again after it.
 */
const answered = new WeakMap<
  ModelClass,
  {
    definitions: ModelClass["attributeDefinitions"];
    entries: readonly FilterAttribute[];
    answers: Map<string, boolean>;
  }
>();

function answersFor(model: ModelClass): Map<string, boolean> {
  const { attributeDefinitions: definitions, filterAttributes } = model;
  const last = answered.get(model);
  const isCurrent =
    last?.definitions === definitions &&
    last.entries.length === filterAttributes.length &&
    last.entries.every((entry, index) => entry === filterAttributes[index]);
  if (isCurrent) return last.answers;
  const answers = new Map<string, boolean>();
  answered.set(model, { definitions, entries: [...filterAttributes], answers });
  return answers;
}

function hasFilteredName(model: ModelClass, given: string): boolean {
  const attribute = attributeName(model, given);
  const { attributeDefinitions } = model;
  if (secretAttributeNames(attributeDefinitions).has(attribute)) return true;
  if (attributeDefinitions.get(attribute)?.encrypted !== undefined) return true;
  const names = [
    attribute,
    ...[...model.attributeAliases].filter(([, name]) => name === attribute).map(([alias]) => alias),
  ];
  return names.some((name) => isNameFiltered(model, name));
}

/** Whether one name matches an entry of `model`'s `filterAttributes`. */
function isNameFiltered(model: ModelClass, attribute: string): boolean {
  const name = underscore(attribute); // already lowercase
  return model.filterAttributes.some((entry) =>
    typeof entry === "string"
      ? name.includes(entry.toLowerCase()) || name.includes(underscore(entry))
      : attribute.search(entry) !== -1 || name.search(entry) !== -1,
  );
}

/** The values of `attributes` that `model` filters, so a message can tell not to show them. */
export function filteredValues(model: ModelClass, attributes: Record<string, unknown>): unknown[] {
  return Object.entries(attributes)
    .filter(([name]) => isFiltered(model, name))
    .map(([, value]) => value);
}

/** A bound value D1 gets as `value`, and listeners see as `shown`. */
export class Filtered {
  readonly value: unknown;
  readonly shown: unknown;

  constructor(value: unknown, shown: unknown = FILTERED) {
    this.value = value;
    this.shown = shown;
  }
}

/**
 * A primary key as an error shows it, `"[FILTERED]"` for a filtered attribute's value: a composite
 * key's as `(1, 2)` (#650).
 */
export function shownKey(model: ModelClass, key: unknown): string {
  const shown = shownKeyValues(model, key);
  return isComposite(model) ? `(${shown.join(", ")})` : shown[0]!;
}

/** A primary key with its attributes' names, as an error shows it: `id 5`, or `shopId 1 and id 2`. */
export function shownNamedKey(model: ModelClass, key: unknown): string {
  const shown = shownKeyValues(model, key);
  return keyNames(model)
    .map((name, index) => `${name} ${shown[index]}`)
    .join(" and ");
}

/** Each of a primary key's values as an error shows it. */
function shownKeyValues(model: ModelClass, key: unknown): string[] {
  const values = keyValues(model, key);
  return keyNames(model).map((name, index) =>
    isFiltered(model, name) ? FILTERED : String(values[index]),
  );
}

/**
 * The values a database binds, a datetime in the `form` it takes one in (#697): only its driver
 * sends that form, so listeners and `toSql` still see the ISO text.
 */
export function boundValueAs(form: DatetimeText): (param: unknown) => unknown {
  return (param) => {
    const value = param instanceof Filtered ? param.value : param;
    return value instanceof DatetimeCell ? datetimeText(value.iso, form) : value;
  };
}

/** A datetime cell's ISO text, or any other value as it is. */
const isoOf = (value: unknown) => (value instanceof DatetimeCell ? value.iso : value);

/** The value a database binds: a datetime as ISO text. */
export const boundValue = boundValueAs("iso");

/** The value listeners see. */
export function shownValue(param: unknown): unknown {
  return isoOf(param instanceof Filtered ? param.shown : param);
}
