// Checks the locale files a Model reads when it's first used (#856): each locale has plural rules, each message is text or plural forms, each Model part names one of the schema's Models, and the parts it reads name its attributes.
import { ancestors } from "./ancestors.ts";
import { InvalidModel } from "./errors.ts";
import { hasPluralRules, unknownLocale } from "./locales.ts";
import { isObject, localeFileKey, modelPart, registeredLocales } from "./locale-files.ts";
import type { LocaleFile } from "./locale-files.ts";

/** What a Model the files are checked for has: its name, its schema's Models, and the names messages can name. */
export interface CheckedModel {
  readonly name: string;
  readonly schema?: { readonly models?: Readonly<Record<string, string>> };
  readonly known: ReadonlySet<string>;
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

/** What's wrong with a Model's part of a file: its attribute names are text, and its messages messages. */
function partProblem(part: unknown, path: string): string | undefined {
  if (!isObject(part)) return `${path} isn't an object`;
  const { attributes, messages } = part;
  if (attributes !== undefined && !isObject(attributes))
    return `${path}.attributes isn't names by attribute`;
  const notText = Object.entries(attributes ?? {}).find(([, name]) => typeof name !== "string");
  if (notText !== undefined) return `${path}.attributes.${notText[0]} isn't text`;
  return messagesProblem(messages, `${path}.messages`);
}

/** A Model part the schema has no Model for, so a misspelled one isn't left unread. */
function unknownModelProblem(
  models: Readonly<Record<string, unknown>>,
  model: CheckedModel,
): string | undefined {
  const names = model.schema?.models;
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
function unknownNameProblem(
  file: LocaleFile,
  model: CheckedModel,
  chain: object[],
): string | undefined {
  return firstProblem(chain, (each) => {
    const part = modelPart(file, each);
    // A class without attributes, as the app's base class, has no names to check them against.
    if (part === undefined || hasNoAttributes(each)) return undefined;
    const key = `arbor.models.${localeFileKey((each as { modelName: string }).modelName)}`;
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

/** Whether a class has no attributes of its own to name, as the app's base class. */
function hasNoAttributes(each: object): boolean {
  const { attributeDefinitions } = each as { attributeDefinitions?: ReadonlyMap<string, unknown> };
  return (attributeDefinitions?.size ?? 0) === 0;
}

/** What's wrong with a file's Model parts: each one's shape, then its Model and the names it gives. */
function modelsProblem(file: LocaleFile, model: CheckedModel, chain: object[]): string | undefined {
  const models = file.arbor?.models;
  if (models === undefined) return undefined;
  if (!isObject(models)) return "arbor.models isn't parts by Model";
  return (
    firstProblem(Object.entries(models), ([key, part]) =>
      partProblem(part, `arbor.models.${key}`),
    ) ??
    unknownModelProblem(models, model) ??
    unknownNameProblem(file, model, chain)
  );
}

/** What's wrong with one file a Model reads, if anything, by the key it's at. */
function fileProblem(file: unknown, model: CheckedModel, chain: object[]): string | undefined {
  if (!isObject(file)) return "the file isn't an object";
  const { arbor } = file;
  if (arbor === undefined) return undefined;
  if (!isObject(arbor)) return "arbor isn't an object";
  return (
    messagesProblem(arbor.messages, "arbor.messages") ??
    modelsProblem(file as LocaleFile, model, chain)
  );
}

/** Checks the locale files a Model reads, when it's first used; a problem is `InvalidModel`. */
export function rejectBadLocaleFiles(modelClass: object, model: CheckedModel): void {
  const registered = registeredLocales(modelClass);
  if (registered === undefined) return;
  if (!isObject(registered.locales)) {
    throw new InvalidModel(
      `${model.name}'s locales isn't an object of files by locale: give \`static locales = { en, pl }\``,
    );
  }
  const chain = ancestors(modelClass);
  for (const [locale, file] of Object.entries(registered.locales)) {
    if (!hasPluralRules(locale))
      throw new InvalidModel(unknownLocale(`${model.name}'s locales`, locale));
    const problem = fileProblem(file, model, chain);
    if (problem !== undefined)
      throw new InvalidModel(`${model.name}'s locales "${locale}": ${problem}`);
  }
}
