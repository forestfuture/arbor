// Choosing a request's locale from its Accept-Language header, among the locales an app has (#857): the header's languages by weight, each matched exactly, by its language, then by another region of it.
import { ancestors } from "./ancestors.ts";
import { declaredByClass } from "./declarations.ts";
import { isObject, localesAsGiven } from "./locale-files.ts";
import { canonicalLocale } from "./locales.ts";

/**
 * What `localeFor` reads: a request, its `Accept-Language` header's text, or no header.
 * @unnamed
 */
export type AcceptLanguage = Request | string | null | undefined;

/** A class whose locales `localeFor` chooses among. */
interface LocaleOwner {
  readonly defaultLocale: string;
}

/** One language the header accepts, in canonical case (or `*`), and its weight, from 0 to 1. */
interface Preference {
  readonly tag: string;
  readonly weight: number;
}

/** A tag in canonical case; none for one that isn't well formed. */
function canonicalOrNone(tag: string): string | undefined {
  try {
    return canonicalLocale(tag);
  } catch {
    return undefined;
  }
}

/** A locale's language alone: `pt-BR` → `pt`; the tag itself for one `Intl.Locale` can't read. */
function languageOf(locale: string): string {
  try {
    return new Intl.Locale(locale).language;
  } catch {
    return locale;
  }
}

/** Whether every character of `text` is one of `allowed`. */
function isOnly(text: string, allowed: string): boolean {
  return text.split("").every((character) => allowed.includes(character));
}

/**
 * A weight as the header writes it, `0` to `1` with up to three decimals (`0.8`, `1.000`), as a
 * number; none for any other text.
 */
function parsedWeight(text: string): number | undefined {
  const [whole, decimals = "", ...rest] = text.split(".");
  if (rest.length > 0 || decimals.length > 3) return undefined;
  if (whole === "0" && isOnly(decimals, "0123456789")) return Number(`0.${decimals}`);
  return whole === "1" && isOnly(decimals, "0") ? 1 : undefined;
}

/** The weight an entry's parameters give: 1 without any; none unless they're one `q=` weight. */
function entryWeight(parameters: readonly string[]): number | undefined {
  if (parameters.length === 0) return 1;
  const [name, value, ...rest] = parameters[0]!.split("=");
  const isWeight =
    parameters.length === 1 && rest.length === 0 && name?.trim().toLowerCase() === "q";
  return isWeight && value !== undefined ? parsedWeight(value.trim()) : undefined;
}

/** One entry of the header, as `pl-PL;q=0.9`; none when it's malformed. */
function preferenceOf(entry: string): Preference | undefined {
  const [range = "", ...parameters] = entry.split(";");
  const trimmed = range.trim();
  const tag = trimmed === "*" ? "*" : canonicalOrNone(trimmed);
  const weight = entryWeight(parameters);
  return tag === undefined || trimmed === "" || weight === undefined ? undefined : { tag, weight };
}

/** The header's languages, highest weight first, those with the same weight in the header's order. */
function preferencesIn(header: string): Preference[] {
  const preferences = header.split(",").flatMap((entry) => preferenceOf(entry) ?? []);
  // A stable sort, so entries of the same weight keep their order.
  return preferences.toSorted((a, b) => b.weight - a.weight);
}

/** The locales a class's calls name and those of the classes it extends, class by class, base class first. */
function calledLocales(model: object): string[] {
  const byClass = new Map<object, string[]>();
  for (const kind of ["errorMessages", "humanAttributeNames"] as const) {
    for (const { from, values } of declaredByClass(model, kind)) {
      const named = values.flatMap(({ locale }) => locale ?? []);
      byClass.set(from, [...(byClass.get(from) ?? []), ...named]);
    }
  }
  return ancestors(model)
    .toReversed()
    .flatMap((each) => byClass.get(each) ?? []);
}

/**
 * The locales a class has, in canonical case and in turn: its default locale, its locale files',
 * then those its calls and those of the classes it extends name.
 */
function appLocales(model: LocaleOwner): string[] {
  const files = localesAsGiven(model)?.locales;
  const given = [model.defaultLocale, ...(isObject(files) ? Object.keys(files) : [])];
  const locales = [...given, ...calledLocales(model)].flatMap((tag) => canonicalOrNone(tag) ?? []);
  return [...new Set(locales)];
}

/** The app's locale for a tag: the same one, its language, or another region of its language. */
function matchOf(tag: string, locales: readonly string[]): string | undefined {
  const language = languageOf(tag);
  return (
    locales.find((locale) => locale === tag) ??
    locales.find((locale) => locale === language) ??
    locales.find((locale) => languageOf(locale) === language)
  );
}

/**
 * The app's locales the header doesn't refuse: a language with a weight of 0 refuses its locale,
 * and each region of it (`pt;q=0` refuses `pt-BR` too).
 */
function acceptableLocales(
  locales: readonly string[],
  preferences: readonly Preference[],
): string[] {
  const refused = preferences.filter(({ tag, weight }) => weight === 0 && tag !== "*");
  return locales.filter(
    (locale) => !refused.some(({ tag }) => locale === tag || locale.startsWith(`${tag}-`)),
  );
}

/**
 * The locale a request's `Accept-Language` header chooses among those a class has: the first of
 * its languages, by weight, that matches one, else the class's default locale. Never throws.
 */
export function localeFor(model: LocaleOwner, request: AcceptLanguage): string {
  const header =
    typeof request === "string" ? request : (request?.headers.get("Accept-Language") ?? "");
  const defaultLocale = canonicalOrNone(model.defaultLocale) ?? model.defaultLocale;
  const preferences = preferencesIn(header);
  const acceptable = acceptableLocales(appLocales(model), preferences);
  for (const { tag, weight } of preferences) {
    if (weight === 0) continue;
    const found =
      tag === "*"
        ? acceptable.find((locale) => locale === defaultLocale)
        : matchOf(tag, acceptable);
    if (found !== undefined) return found;
  }
  return defaultLocale;
}
