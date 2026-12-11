// Error messages: the built-in English ones, a Model's own in each locale from its calls and the app's locale files, their plural forms, and looking one up in the current locale when it's read (#88, #214, #211, #856).
import { currentLocale } from "./current-locale.ts";
import { declare, declaredByClass, isSealed } from "./declarations.ts";
import type { AssociationName, AttributesOf, ModelClass } from "./model.ts";
import { InvalidModel } from "./errors.ts";
import { FILTERED, isFiltered } from "./filtering.ts";
import { underscore } from "./naming.ts";
import { canonicalLocale, hasPluralRules, pluralRulesOf, unknownLocale } from "./locales.ts";
import { ancestors } from "./ancestors.ts";
import { fileMessages, fileNames, registeredFiles } from "./locale-files.ts";

/**
 * An error's message, after the attribute's name: `"can't be blank"`. With a count, one for
 * each plural form: `{ one: "needs 1 character", other: "needs %{count} characters" }`. The
 * forms are those of the locale it's read in (`zero`, `one`, `two`, `few`, `many`), and `other` is
 * used for any count without its own (#214).
 */
export type ErrorMessage =
  | string
  | {
      readonly zero?: string;
      readonly one?: string;
      readonly two?: string;
      readonly few?: string;
      readonly many?: string;
      readonly other: string;
    };

/**
 * What a Model's error messages and attribute names can name: its attributes, its associations
 * and `"base"`; any name on a class without attributes (the app's base class).
 * @unnamed
 */
export type ErrorAttributeName<R> = [AttributesOf<R>] extends [never]
  ? string
  : (keyof AttributesOf<R> & string) | AssociationName<R> | "base";

/** The options of `errorMessages` and `humanAttributeNames`: the locale they're in, else the Model's default. */
export interface LocaleOption {
  readonly locale?: string;
}

/** One `errorMessages` call: its messages, and the locale it named, if any. */
export interface LocalizedMessages extends LocaleOption {
  readonly messages: ErrorMessages;
}

/** One `humanAttributeNames` call: its names, and the locale it named, if any. */
export interface LocalizedNames extends LocaleOption {
  readonly names: Readonly<Record<string, string>>;
}

/** The messages of `restrictDependentDestroy`, for a has-one and a has-many association. */
export interface RestrictMessages {
  readonly hasOne: string;
  readonly hasMany: string;
}

/** Messages by attribute name (`N`: the names a Model has), then error type. */
export type AttributeErrorMessages<N extends string = string> = {
  readonly [K in N]?: { readonly [type: string]: ErrorMessage };
};

/**
 * What `errorMessages` declares: messages by error type (`blank`, `tooShort`, or a type of your
 * own), and under `attributes`, by attribute and type, which win over the class's others.
 */
export interface ErrorMessages<N extends string = string> {
  readonly [type: string]: ErrorMessage | RestrictMessages | AttributeErrorMessages<N> | undefined;
  readonly attributes?: AttributeErrorMessages<N>;
  readonly restrictDependentDestroy?: RestrictMessages;
}

/** @internal The built-in English messages, where no class has its own (listed in the guide). */
export const builtInMessages: ErrorMessages = {
  blank: "can't be blank",
  present: "must be blank",
  invalid: "is invalid",
  required: "must exist",
  inclusion: "is not included in the list",
  exclusion: "is reserved",
  accepted: "must be accepted",
  confirmation: "doesn't match %{attribute}",
  taken: "has already been taken",
  tooShort: {
    one: "is too short (minimum is 1 character)",
    other: "is too short (minimum is %{count} characters)",
  },
  tooLong: {
    one: "is too long (maximum is 1 character)",
    other: "is too long (maximum is %{count} characters)",
  },
  wrongLength: {
    one: "is the wrong length (should be 1 character)",
    other: "is the wrong length (should be %{count} characters)",
  },
  notANumber: "is not a number",
  notAnInteger: "must be an integer",
  greaterThan: "must be greater than %{count}",
  greaterThanOrEqualTo: "must be greater than or equal to %{count}",
  lessThan: "must be less than %{count}",
  lessThanOrEqualTo: "must be less than or equal to %{count}",
  equalTo: "must be equal to %{count}",
  otherThan: "must be other than %{count}",
  in: "must be in %{count}",
  odd: "must be odd",
  even: "must be even",
  passwordTooLong: "is too long",
  restrictDependentDestroy: {
    hasOne: "Cannot delete record because a dependent %{record} exists",
    hasMany: "Cannot delete record because dependent %{record} exist",
  },
};

/**
 * The values an error's message can show as `%{name}`, such as `count`.
 * @unnamed
 */
export type ErrorValues = Readonly<Record<string, string | number>>;

/** One error, as `Errors` keeps it: its message is looked up when it's read, unless it's given. */
export interface ErrorEntry {
  attribute: string;
  type: string;
  values: ErrorValues;
  /** A message given as text, used as it is. */
  message?: string;
  /** The message's form to use, such as `restrictDependentDestroy`'s `hasOne`; else `count`'s plural form. */
  form?: string;
}

/** Where an error's message comes from: the record's Model, and its values for `%{value}`. */
export interface MessageSource {
  model: ModelClass;
  read: (attribute: string) => unknown;
}

/** A message as a class declares it, for one type: its text, or its forms by name. */
type Template = string | { readonly [form: string]: string | undefined };

/** The built-in messages' language. */
const english = "en";

/** A Model's `defaultLocale` must be one this runtime has plural rules for, not quietly English (#214). */
export function rejectUnknownLocale(model: ModelClass): void {
  const { defaultLocale: locale } = model;
  // A scope named defaultLocale is refused with the other scope names, which says why.
  if (typeof locale === "function" || hasPluralRules(locale)) return;
  throw new InvalidModel(unknownLocale(`${model.name}'s defaultLocale`, locale));
}

/**
 * The locale an `errorMessages` or `humanAttributeNames` call names, in its canonical case; one
 * this runtime has no plural rules for is `InvalidModel` when it's declared.
 */
function declaredLocale(
  model: { readonly name: string },
  declaration: "errorMessages" | "humanAttributeNames",
  locale: string | undefined,
): string | undefined {
  if (locale === undefined) return undefined;
  if (!hasPluralRules(locale)) {
    throw new InvalidModel(unknownLocale(`${model.name}'s ${declaration} locale`, locale));
  }
  return canonicalLocale(locale);
}

/** Adds an `errorMessages` call to `model`, in the locale it names, if any. */
export function declareMessages(
  model: { readonly name: string },
  messages: ErrorMessages,
  locale?: string,
): void {
  const named = declaredLocale(model, "errorMessages", locale);
  declare(model, "errorMessages", { messages, locale: named });
}

/** Adds a `humanAttributeNames` call to `model`, in the locale it names, if any. */
export function declareNames(
  model: { readonly name: string },
  names: Readonly<Record<string, string>>,
  locale?: string,
): void {
  const named = declaredLocale(model, "humanAttributeNames", locale);
  declare(model, "humanAttributeNames", { names, locale: named });
}

/** `object[key]` when it's the object's own, so `toString` is never a message. */
function ownValue<T>(
  object: { readonly [key: string]: T } | undefined,
  key: string,
): T | undefined {
  return object !== undefined && Object.hasOwn(object, key) ? object[key] : undefined;
}

/** One class's `errorMessages` calls as one: a later call's message wins, type by type. */
function mergedCalls(calls: readonly ErrorMessages[]): ErrorMessages {
  const attributes = new Map<string, Record<string, ErrorMessage>>();
  for (const call of calls) {
    for (const [name, types] of Object.entries(call.attributes ?? {})) {
      attributes.set(name, { ...attributes.get(name), ...types });
    }
  }
  return Object.fromEntries([
    ...calls.flatMap((call) => Object.entries(call)),
    ["attributes", Object.fromEntries(attributes)],
  ]) as ErrorMessages;
}

/**
 * The locale a call declares for: the one it names, else the default locale of the Model reading
 * it, so a base class's messages without one serve a Model whatever its `defaultLocale`.
 */
function localeOfCall(call: LocaleOption, model: ModelClass): string {
  return call.locale ?? canonicalLocale(model.defaultLocale);
}

/** One class's `errorMessages` calls by locale, each locale's calls as one. */
function messagesByLocale(
  calls: readonly LocalizedMessages[],
  model: ModelClass,
): Map<string, ErrorMessages> {
  const grouped = new Map<string, ErrorMessages[]>();
  for (const call of calls) {
    const locale = localeOfCall(call, model);
    grouped.set(locale, [...(grouped.get(locale) ?? []), call.messages]);
  }
  return new Map([...grouped].map(([locale, inLocale]) => [locale, mergedCalls(inLocale)]));
}

/**
 * A Model's attribute names by locale: for each class, base class first, the locale files' names
 * for every Model (at the class registering them), its part of the files, then its
 * `humanAttributeNames` calls, so the nearest class's latest name wins.
 */
function namesByLocale(model: ModelClass): Map<string, Map<string, string>> {
  const calls = new Map(
    declaredByClass(model, "humanAttributeNames").map(({ from, values }) => [from, values]),
  );
  const registered = registeredFiles(model);
  const byLocale = new Map<string, Map<string, string>>();
  const add = (locale: string, given: Readonly<Record<string, string>>) => {
    const names = byLocale.get(locale) ?? new Map<string, string>();
    for (const [attribute, name] of Object.entries(given)) names.set(attribute, name);
    byLocale.set(locale, names);
  };
  for (const each of ancestors(model).toReversed()) {
    for (const [locale, names] of registered ? fileNames(registered, each) : []) add(locale, names);
    for (const call of calls.get(each) ?? []) add(localeOfCall(call, model), call.names);
  }
  return byLocale;
}

/**
 * A Model's messages by locale, nearest class first: each class's `errorMessages` calls, then its
 * part of the locale files, then, on the class registering them, their messages for every Model.
 */
function messagesByClass(model: ModelClass): Map<string, ErrorMessages>[] {
  const calls = new Map(
    declaredByClass(model, "errorMessages").map(({ from, values }) => [
      from,
      messagesByLocale(values, model),
    ]),
  );
  const registered = registeredFiles(model);
  return ancestors(model).flatMap((each) => [
    ...(calls.has(each) ? [calls.get(each)!] : []),
    ...(registered ? fileMessages(registered, each) : []),
  ]);
}

/** A Model's messages by locale, nearest class first; and its attribute names by locale. */
interface Catalog {
  messages: readonly ReadonlyMap<string, ErrorMessages>[];
  names: ReadonlyMap<string, ReadonlyMap<string, string>>;
}

// Module-level, but not request state (ADR-0003): a sealed Model's declarations never change.
const catalogs = new WeakMap<ModelClass, Catalog>();

/** A Model's catalog, built once it's sealed; before that, built afresh, as declarations can still come. */
function catalogOf(model: ModelClass): Catalog {
  const kept = catalogs.get(model);
  if (kept !== undefined) return kept;
  const catalog = { messages: messagesByClass(model), names: namesByLocale(model) };
  if (isSealed(model)) catalogs.set(model, catalog);
  return catalog;
}

/** A locale, then its language alone when it names a region or script: `pt-BR`, then `pt`. */
function withItsLanguage(locale: string): string[] {
  return [locale, new Intl.Locale(locale).language];
}

/**
 * The locales a message is looked up in, in turn: the current one, then the Model's default,
 * each followed by its language alone.
 */
function lookupLocales(model: ModelClass): string[] {
  const defaultLocale = canonicalLocale(model.defaultLocale);
  const current = currentLocale() ?? defaultLocale;
  return [...new Set([...withItsLanguage(current), ...withItsLanguage(defaultLocale)])];
}

/** A message as a class declares it, and the locale whose plural rules choose its form. */
interface LocalizedTemplate {
  template: Template;
  locale: string;
}

/** The message for a type in one set of messages: for the attribute, then the class's own. */
function messageIn(
  messages: ErrorMessages | undefined,
  attribute: string,
  type: string,
): Template | undefined {
  const found =
    ownValue(ownValue(messages?.attributes, attribute), type) ?? ownValue(messages, type);
  return found as Template | undefined;
}

/**
 * The message for a type: in each lookup locale, for the attribute, then the class's own, nearest
 * class first; then the built-in one, which is English, so English rules choose its form.
 */
function templateFor(
  model: ModelClass,
  attribute: string,
  type: string,
): LocalizedTemplate | undefined {
  if (type === "attributes") return undefined;
  const { messages } = catalogOf(model);
  for (const locale of lookupLocales(model)) {
    for (const byLocale of messages) {
      const template = messageIn(byLocale.get(locale), attribute, type);
      if (template !== undefined) return { template, locale };
    }
  }
  const template = messageIn(builtInMessages, attribute, type);
  return template === undefined ? undefined : { template, locale: english };
}

/**
 * The plural form for `count`: its language's, except that a message's own `zero` form is used
 * for 0 whatever the language's rules, so English can have one too.
 */
function pluralForm(template: Exclude<Template, string>, count: number, locale: string): string {
  if (count === 0 && ownValue(template, "zero") !== undefined) return "zero";
  return pluralRulesOf(locale).select(count);
}

/** The text of a message: the form the entry names, or else the plural form for `count`. */
function messageText(
  localized: LocalizedTemplate | undefined,
  entry: ErrorEntry,
): string | undefined {
  if (localized === undefined) return undefined;
  const { template, locale } = localized;
  if (typeof template === "string") return template;
  const { count } = entry.values;
  const form =
    entry.form ?? (typeof count === "number" ? pluralForm(template, count, locale) : "other");
  return ownValue(template, form) ?? template.other;
}

/** "createdAt" → "Created at" */
function inWords(name: string): string {
  // A copied error's attribute names its association too: "posts.title" is "Posts title".
  const words = underscore(name).replaceAll(/[_.]/g, " ");
  return words.charAt(0).toUpperCase() + words.slice(1);
}

/** An attribute's name as messages show it: a class's `humanAttributeNames` in a lookup locale, or "Created at". */
export function humanAttributeName(model: ModelClass, attribute: string): string {
  const { names } = catalogOf(model);
  for (const locale of lookupLocales(model)) {
    const name = names.get(locale)?.get(attribute);
    if (name !== undefined) return name;
  }
  return inWords(attribute);
}

/** An attribute's value as `%{value}` shows it. */
function shownValue(source: MessageSource, attribute: string): string {
  if (attribute === "base") return "";
  const value = source.read(attribute);
  if (value === null || value === undefined) return "";
  if (isFiltered(source.model, attribute)) return FILTERED;
  if (value instanceof Date) return value.toISOString();
  return typeof value === "object" ? JSON.stringify(value) : String(value as string | number);
}

/** An entry's message: given, or looked up now, with its `%{name}` placeholders filled in. */
export function messageOf(source: MessageSource, entry: ErrorEntry): string {
  if (entry.message !== undefined) return entry.message;
  const { model } = source;
  const text = messageText(templateFor(model, entry.attribute, entry.type), entry);
  if (text === undefined) throw missingMessage(model, entry);
  return text.replace(/%\{(\w+)\}/g, (placeholder, name: string) => {
    // A confirmation's message names the attribute it confirms, given in its values (#356).
    if (name === "attribute") {
      return String(ownValue(entry.values, name) ?? humanAttributeName(model, entry.attribute));
    }
    if (name === "model") return inWords(model.modelName);
    if (name === "value") return shownValue(source, entry.attribute);
    return String(ownValue(entry.values, name) ?? placeholder);
  });
}

/** The error for a type no class has a message for. */
function missingMessage(model: ModelClass, entry: ErrorEntry): TypeError {
  const where = `${model.name}'s errorMessages, or a class it extends`;
  return new TypeError(
    `No message for the error "${entry.type}" on "${entry.attribute}": add one to ${where}, ` +
      `as ${entry.type} or attributes.${entry.attribute}.${entry.type}`,
  );
}

/** The attributes each class names in its `errorMessages` or `humanAttributeNames`, nearest class first. */
export function attributesNamedInMessages(
  model: ModelClass,
): { from: ModelClass; declaration: "errorMessages" | "humanAttributeNames"; names: string[] }[] {
  return [
    ...declaredByClass(model, "errorMessages").map(({ from, values }) => ({
      from: from as ModelClass,
      declaration: "errorMessages" as const,
      names: values.flatMap((value) => Object.keys(value.messages.attributes ?? {})),
    })),
    ...declaredByClass(model, "humanAttributeNames").map(({ from, values }) => ({
      from: from as ModelClass,
      declaration: "humanAttributeNames" as const,
      names: values.flatMap((value) => Object.keys(value.names)),
    })),
  ];
}
