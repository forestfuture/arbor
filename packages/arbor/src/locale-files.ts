// Locale files (#856): an app's error messages and attribute names in each locale, from the JSON files it registers with `static locales`, read for every Model and as each Model's part.
import type { ErrorMessages } from "./error-messages.ts";
import { ancestors } from "./ancestors.ts";
import { canonicalLocale } from "./locales.ts";
import { camelize, underscore } from "./naming.ts";

/** One Model's part of a locale file: its attribute names, and its messages as `errorMessages` takes them. */
export interface LocaleFileModel {
  readonly attributes?: Readonly<Record<string, string>>;
  readonly messages?: ErrorMessages;
}

/**
 * A locale file, such as `locales/pl.json`: under `arbor`, messages and attribute names for every
 * Model, and each Model's own part by its `modelName` in camelCase. Arbor reads nothing outside
 * `arbor`.
 */
export interface LocaleFile {
  readonly arbor?: {
    readonly messages?: ErrorMessages;
    readonly attributes?: Readonly<Record<string, string>>;
    readonly models?: Readonly<Record<string, LocaleFileModel>>;
  };
  readonly [key: string]: unknown;
}

/** What `static locales` holds: a locale file for each locale, by its BCP 47 tag. */
export type LocaleFiles = Readonly<Record<string, LocaleFile>>;

/** The files a Model reads, each by its locale in canonical case, and the class that registers them. */
export interface RegisteredFiles {
  readonly owner: object;
  readonly files: readonly (readonly [locale: string, file: LocaleFile])[];
}

/** Whether `value` is a plain object, as a JSON object is. */
export function isObject(value: unknown): value is Readonly<Record<string, unknown>> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

/** `object[key]` when it's the object's own, so `toString` is never a Model's part. */
function own(object: unknown, key: string): unknown {
  return isObject(object) && Object.hasOwn(object, key) ? object[key] : undefined;
}

/** The key of a Model's part of a file: its `modelName` in camelCase, `LineItem` → `lineItem`. */
export function localeFileKey(modelName: string): string {
  return camelize(underscore(modelName));
}

/** The nearest class setting `locales`, and the files there as it gives them; none when unset. */
export function localesAsGiven(model: object): { owner: object; locales: unknown } | undefined {
  const owner = ancestors(model).find((each) => Object.hasOwn(each, "locales"));
  const locales: unknown = (owner as { locales?: unknown } | undefined)?.locales;
  return owner === undefined || locales === undefined ? undefined : { owner, locales };
}

/** The files a Model reads, once they're checked; none when no class it extends sets `locales`. */
export function registeredFiles(model: object): RegisteredFiles | undefined {
  const registered = localesAsGiven(model);
  if (registered === undefined) return undefined;
  const files = Object.entries(registered.locales as LocaleFiles).map(
    ([locale, file]) => [canonicalLocale(locale), file] as const,
  );
  return { owner: registered.owner, files };
}

/** A class's `modelName`, if it has one. */
function modelNameOf(modelClass: object | null): string | undefined {
  const { modelName } = (modelClass ?? {}) as { modelName?: unknown };
  return typeof modelName === "string" && modelName !== "" ? modelName : undefined;
}

/**
 * The key of a class's own part of a file: its `modelName` in camelCase. None when it has no
 * name, or inherits its name from the class it extends, so it reads that class's part below that
 * class's calls.
 */
export function partKey(modelClass: object): string | undefined {
  const modelName = modelNameOf(modelClass);
  if (modelName === undefined || modelName === modelNameOf(Object.getPrototypeOf(modelClass))) {
    return undefined;
  }
  return localeFileKey(modelName);
}

/** A class's own part of a file; none for a class without one. */
export function modelPart(file: LocaleFile, modelClass: object): LocaleFileModel | undefined {
  const key = partKey(modelClass);
  if (key === undefined) return undefined;
  return own(own(file.arbor, "models"), key) as LocaleFileModel | undefined;
}

/** Messages by locale, from each file that has them where `messagesOf` looks. */
function messagesInEachFile(
  registered: RegisteredFiles,
  messagesOf: (file: LocaleFile) => unknown,
): Map<string, ErrorMessages> {
  const messages = new Map<string, ErrorMessages>();
  for (const [locale, file] of registered.files) {
    const found = messagesOf(file);
    if (isObject(found)) messages.set(locale, found as ErrorMessages);
  }
  return messages;
}

/**
 * A class's messages from the files, by locale, as it ranks below the class's own calls: its part
 * of each file, then, on the class registering the files, their messages for every Model.
 */
export function fileMessages(
  registered: RegisteredFiles,
  modelClass: object,
): Map<string, ErrorMessages>[] {
  const layers = [
    messagesInEachFile(registered, (file) => own(modelPart(file, modelClass), "messages")),
  ];
  if (modelClass === registered.owner)
    layers.push(messagesInEachFile(registered, (file) => own(file.arbor, "messages")));
  return layers.filter((layer) => layer.size > 0);
}

/**
 * A class's attribute names from the files, by locale, each later one winning: on the class
 * registering the files, their names for every Model, then its part of each file.
 */
export function fileNames(
  registered: RegisteredFiles,
  modelClass: object,
): (readonly [locale: string, names: Readonly<Record<string, string>>])[] {
  const namesIn = (where: (file: LocaleFile) => unknown) =>
    registered.files.flatMap(([locale, file]) => {
      const names = where(file);
      return isObject(names) ? [[locale, names as Readonly<Record<string, string>>] as const] : [];
    });
  return [
    ...(modelClass === registered.owner ? namesIn((file) => own(file.arbor, "attributes")) : []),
    ...namesIn((file) => own(modelPart(file, modelClass), "attributes")),
  ];
}
