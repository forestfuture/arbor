// Locale tags (#214, #211): whether this runtime has a language's plural rules, its rules made once, a tag in its canonical case, and the error for one it lacks.

// Module-level, but not request state (ADR-0003): derived only from the locale.
const pluralRules = new Map<string, Intl.PluralRules>();

/** The plural rules of a language, made once. */
export function pluralRulesOf(locale: string): Intl.PluralRules {
  let rules = pluralRules.get(locale);
  if (rules === undefined) {
    rules = new Intl.PluralRules(locale);
    pluralRules.set(locale, rules);
  }
  return rules;
}

/** Whether this runtime has plural rules for `locale`; a malformed tag has none. */
export function hasPluralRules(locale: string): boolean {
  try {
    return Intl.PluralRules.supportedLocalesOf(locale).length > 0;
  } catch {
    return false;
  }
}

/** A tag in its canonical case, so `"pt-br"` and `"pt-BR"` are one locale. */
export function canonicalLocale(locale: string): string {
  return Intl.getCanonicalLocales(locale)[0] ?? locale;
}

/** What's wrong with a locale this runtime has no plural rules for, `where` naming whose it is. */
export function unknownLocale(where: string, locale: unknown): string {
  return (
    `${where} "${String(locale)}" isn't a language this runtime has plural rules for; ` +
    'use a BCP 47 tag such as "pl" or "pt-BR"'
  );
}
