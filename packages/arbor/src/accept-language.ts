// Choosing a request's locale from its Accept-Language header, among the locales an app has (#857): the header's languages by weight, each matched exactly, by its language, then by another region of it.
import { declaredByClass } from "./declarations.ts";
import { isObject, localesAsGiven } from "./locale-files.ts";
import { canonicalLocale } from "./locales.ts";

/** What `localeFor` reads: a request, its `Accept-Language` header's text, or no header. */
type AcceptLanguage = Request | string | null | undefined;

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

/** A weight's text as a number from 0 to 1; none when it isn't one. */
function weightOf(text: string): number | undefined {
  const trimmed = text.trim();
  const weight = trimmed === "" ? Number.NaN : Number(trimmed);
  return weight >= 0 && weight <= 1 ? weight : undefined;
}

/** The weight an entry's parameters give: 1 without a `q`; none when its `q` isn't a weight. */
function weightIn(parameters: readonly string[]): number | undefined {
  const q = parameters.find((parameter) => parameter.split("=")[0]?.trim().toLowerCase() === "q");
  if (q === undefined) return 1;
  const [, value, ...rest] = q.split("=");
  return value === undefined || rest.length > 0 ? undefined : weightOf(value);
}

/** One entry of the header, as `pl-PL;q=0.9`; none when it's malformed. */
function preferenceOf(entry: string): Preference | undefined {
  const [range = "", ...parameters] = entry.split(";");
  const trimmed = range.trim();
  const tag = trimmed === "*" ? "*" : canonicalOrNone(trimmed);
  const weight = weightIn(parameters);
  return tag === undefined || trimmed === "" || weight === undefined ? undefined : { tag, weight };
}

/** The header's languages, highest weight first, those with the same weight in the header's order. */
function preferencesIn(header: string): Preference[] {
  const preferences = header.split(",").flatMap((entry) => preferenceOf(entry) ?? []);
  // A stable sort, so entries of the same weight keep their order.
  return preferences.toSorted((a, b) => b.weight - a.weight);
}

/** The locales an `errorMessages` or `humanAttributeNames` call names, the base class's first. */
function calledLocales(model: object): string[] {
  return (["errorMessages", "humanAttributeNames"] as const).flatMap((kind) =>
    declaredByClass(model, kind)
      .toReversed()
      .flatMap(({ values }) => values.flatMap(({ locale }) => locale ?? [])),
  );
}

/**
 * The locales a class has, in canonical case and in turn: its default locale, its locale files',
 * then those its calls and those of the classes it extends name.
 */
function appLocales(model: { readonly defaultLocale: string }): string[] {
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
 * The locale a request's `Accept-Language` header chooses among those a class has: the first of
 * its languages, by weight, that matches one, else the class's default locale. Never throws.
 */
export function localeFor(
  model: { readonly defaultLocale: string },
  source: AcceptLanguage,
): string {
  const header =
    typeof source === "string" ? source : (source?.headers.get("Accept-Language") ?? "");
  const locales = appLocales(model);
  const fallback = locales[0] ?? model.defaultLocale;
  const preferences = preferencesIn(header);
  // A language with a weight of 0 isn't acceptable, so no other entry chooses it either.
  const refused = new Set(preferences.filter(({ weight }) => weight === 0).map(({ tag }) => tag));
  const open = locales.filter((locale) => !refused.has(locale));
  for (const { tag, weight } of preferences) {
    if (weight === 0) continue;
    const found = tag === "*" ? open.find((locale) => locale === fallback) : matchOf(tag, open);
    if (found !== undefined) return found;
  }
  return fallback;
}
