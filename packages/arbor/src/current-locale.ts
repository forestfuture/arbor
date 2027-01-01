// `withLocale` (#211): the locale error messages read in for the code it runs, held in an AsyncLocalStorage of its own (ADR-0012).
import { newAsyncStorage, type Storage } from "./async-storage.ts";
import { NODE_COMPATIBILITY } from "./builtin-module.ts";
import { ArborError } from "./errors.ts";
import { canonicalLocale, hasPluralRules, unknownLocale } from "./locales.ts";

/** The storage, once `withLocale` has been called. */
let storage: Storage<string> | undefined;

/**
 * Runs `fn` with error messages read in `locale` (a BCP 47 tag, such as `"pl"`), for the code it
 * runs and everything it awaits. Resolves to what `fn` returns. A locale this runtime has no
 * plural rules for is an error, before `fn` runs.
 */
export async function withLocale<R>(locale: string, fn: () => R | Promise<R>): Promise<R> {
  if (!hasPluralRules(locale)) throw new ArborError(unknownLocale("withLocale's locale", locale));
  storage ??= newAsyncStorage<string>();
  if (storage === undefined) {
    throw new ArborError(`withLocale needs Node.js compatibility: ${NODE_COMPATIBILITY}`);
  }
  return await storage.run(canonicalLocale(locale), fn);
}

/** The locale of the `withLocale` the code runs in, if any. */
export function currentLocale(): string | undefined {
  return storage?.getStore();
}
