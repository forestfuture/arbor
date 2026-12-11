// Checks the locale files a Model reads when it's first used (#856): each locale is given once and has plural rules, each message is text or plural forms, each attribute name is text, each Model part names one of the schema's Models, and the parts it reads name its attributes.
import { ancestors } from "./ancestors.ts";
import { InvalidModel } from "./errors.ts";
import { canonicalLocale, hasPluralRules, unknownLocale } from "./locales.ts";
import { isObject, localeFileKey, localesAsGiven, modelPart, partKey } from "./locale-files.ts";
import type { LocaleFile } from "./locale-files.ts";
import type { ModelClass } from "./model.ts";

/**
 * The Model the files are checked for: its name, its schema's Models, the names its messages can
 * give, and the classes it reads parts of the files for, itself first.
 */
interface CheckedModel {
  readonly name: string;
  readonly schemaModels: Readonly<Record<string, string>> | undefined;
  readonly known: ReadonlySet<string>;
  readonly chain: readonly object[];
}

const pluralForms = new Set(["zero", "one", "two", "few", "many", "other"]);

/** The first problem `problemOf` finds among `items`. */
function firstProblem<T>(
  items: Iterable<T>,
  problemOf: (item: T) => string | undefined,
): string | undefined {
  for (const item of items) {
    const problem = problemOf(item);
    if (problem !== undefined) return problem;
  }
  return undefined;
}

/** What's wrong with one message at `path`: it's text, or plural forms with `other`. */
function messageProblem(message: unknown, path: string): string | undefined {
  if (typeof message === "string") return undefined;
  if (!isObject(message) || typeof message.other !== "string") {
    return `${path} isn't a message; give its text, or its plural forms with "other"`;
  }
  const form = Object.keys(message).find(
    (name) => !pluralForms.has(name) || typeof message[name] !== "string",
  );
  if (form === undefined) return undefined;
  return `${path}.${form} isn't a plural form; use zero, one, two, few, many or other, each with its text`;
}

/** What's wrong with `restrictDependentDestroy`'s messages: one for a has-one, one for a has-many. */
function restrictProblem(messages: unknown, path: string): string | undefined {
  if (
    isObject(messages) &&
    typeof messages.hasOne === "string" &&
    typeof messages.hasMany === "string"
  ) {
    return undefined;
  }
  return `${path} isn't hasOne and hasMany messages, each with its text`;
}

/** What's wrong with messages by attribute, then error type. */
function attributesProblem(attributes: unknown, path: string): string | undefined {
  if (!isObject(attributes)) return `${path} isn't messages by attribute`;
  return firstProblem(Object.entries(attributes), ([attribute, types]) => {
    if (!isObject(types)) return `${path}.${attribute} isn't messages by error type`;
    return firstProblem(Object.entries(types), ([type, message]) =>
      messageProblem(message, `${path}.${attribute}.${type}`),
    );
  });
}

/** What's wrong with messages as `errorMessages` takes them: by type, and by attribute under `attributes`. */
function messagesProblem(messages: unknown, path: string): string | undefined {
  if (messages === undefined) return undefined;
  if (!isObject(messages)) return `${path} isn't messages by error type`;
  return firstProblem(Object.entries(messages), ([type, message]) => {
    const at = `${path}.${type}`;
    if (type === "attributes") return attributesProblem(message, at);
    if (type === "restrictDependentDestroy") return restrictProblem(message, at);
    return messageProblem(message, at);
  });
}

/** What's wrong with attribute names at `path`: each is text. */
function namesProblem(names: unknown, path: string): string | undefined {
  if (names === undefined) return undefined;
  if (!isObject(names)) return `${path} isn't names by attribute`;
  const notText = Object.entries(names).find(([, name]) => typeof name !== "string");
  return notText === undefined ? undefined : `${path}.${notText[0]} isn't text`;
}

/** What's wrong with a Model's part of a file: its attribute names are text, and its messages messages. */
function partProblem(part: unknown, path: string): string | undefined {
  if (!isObject(part)) return `${path} isn't an object`;
  return (
    namesProblem(part.attributes, `${path}.attributes`) ??
    messagesProblem(part.messages, `${path}.messages`)
  );
}

/** A Model part the schema has no Model for, so a misspelled one isn't left unread. */
function unknownModelProblem(
  models: Readonly<Record<string, unknown>>,
  model: CheckedModel,
): string | undefined {
  const names = model.schemaModels;
  if (names === undefined) return undefined;
  const keys = Object.keys(names).map(localeFileKey);
  const unknown = Object.keys(models).find((key) => !keys.includes(key));
  if (unknown === undefined) return undefined;
  const examples = keys.map((key) => `"${key}"`).join(" or ");
  return (
    `arbor.models.${unknown} isn't one of the schema's Models; name each by its modelName in ` +
    `camelCase${examples === "" ? "" : `, such as ${examples}`}`
  );
}

/** A name the parts a Model reads give that isn't one of its attributes or associations. */
function unknownNameProblem(file: LocaleFile, model: CheckedModel): string | undefined {
  return firstProblem(model.chain, (modelClass) => {
    const part = modelPart(file, modelClass);
    // A class without attributes, as the app's base class, has no names to check them against.
    if (part === undefined || hasNoAttributes(modelClass)) return undefined;
    const key = `arbor.models.${partKey(modelClass)!}`;
    const named = [
      ...Object.keys(part.attributes ?? {}).map((name) => [name, `${key}.attributes.${name}`]),
      ...Object.keys(part.messages?.attributes ?? {}).map((name) => [
        name,
        `${key}.messages.attributes.${name}`,
      ]),
    ];
    const unknown = named.find(([name]) => !model.known.has(name!));
    if (unknown === undefined) return undefined;
    return `${unknown[1]} isn't one of ${model.name}'s attributes or associations; name them exactly`;
  });
}

/** Whether a class has no attributes to name, as the app's base class: names it lists apply where a Model has them. */
export function hasNoAttributes(modelClass: object): boolean {
  const { attributeDefinitions } = modelClass as {
    attributeDefinitions?: ReadonlyMap<string, unknown>;
  };
  return (attributeDefinitions?.size ?? 0) === 0;
}

/** What's wrong with a file's Model parts: each one's shape, then its Model and the names it gives. */
function modelsProblem(file: LocaleFile, model: CheckedModel): string | undefined {
  const models = file.arbor?.models;
  if (models === undefined) return undefined;
  if (!isObject(models)) return "arbor.models isn't parts by Model";
  return (
    firstProblem(Object.entries(models), ([key, part]) =>
      partProblem(part, `arbor.models.${key}`),
    ) ??
    unknownModelProblem(models, model) ??
    unknownNameProblem(file, model)
  );
}

/** What's wrong with one file a Model reads, if anything, by the key it's at. */
function fileProblem(file: unknown, model: CheckedModel): string | undefined {
  if (!isObject(file)) return "the file isn't an object";
  const { arbor } = file;
  if (arbor === undefined) return undefined;
  if (!isObject(arbor)) return "arbor isn't an object";
  return (
    messagesProblem(arbor.messages, "arbor.messages") ??
    namesProblem(arbor.attributes, "arbor.attributes") ??
    modelsProblem(file as LocaleFile, model)
  );
}

/** A locale given twice, its keys the same but for case, which would leave one file unread. */
function repeatedLocaleProblem(locales: readonly string[]): string | undefined {
  const seen = new Map<string, string>();
  for (const locale of locales) {
    const canonical = canonicalLocale(locale);
    const earlier = seen.get(canonical);
    if (earlier !== undefined) {
      return `give "${canonical}" twice, as "${earlier}" and "${locale}"; give it once`;
    }
    seen.set(canonical, locale);
  }
  return undefined;
}

/** What's wrong with `locales` as a whole: files by locale, each locale with plural rules and given once. */
function localesProblem(locales: unknown, name: string): string | undefined {
  if (!isObject(locales)) {
    return `${name}'s locales isn't an object of files by locale: give \`static locales = { en, pl }\``;
  }
  const unknown = Object.keys(locales).find((locale) => !hasPluralRules(locale));
  if (unknown !== undefined) return unknownLocale(`${name}'s locales`, unknown);
  const repeated = repeatedLocaleProblem(Object.keys(locales));
  return repeated === undefined ? undefined : `${name}'s locales ${repeated}`;
}

/** Checks the locale files a Model reads, when it's first used; a problem is `InvalidModel`. */
export function rejectBadLocaleFiles(modelClass: ModelClass, known: ReadonlySet<string>): void {
  const given = localesAsGiven(modelClass);
  if (given === undefined) return;
  const { name } = modelClass;
  const problem = localesProblem(given.locales, name);
  if (problem !== undefined) throw new InvalidModel(problem);
  const model = {
    name,
    schemaModels: modelClass.schema?.models,
    known,
    chain: ancestors(modelClass),
  };
  for (const [locale, file] of Object.entries(given.locales as Readonly<Record<string, unknown>>)) {
    const fileError = fileProblem(file, model);
    if (fileError !== undefined)
      throw new InvalidModel(`${name}'s locales "${locale}": ${fileError}`);
  }
}
