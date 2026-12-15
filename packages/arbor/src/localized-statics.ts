// The statics for error messages in each language (#88, #214, #211, #856, #857): `defaultLocale`, `locales`, `localeFor`, `errorMessages`, `humanAttributeNames` and `humanAttributeName`, between Model and its record methods, so model.ts stays the record class's own.
import {
  declareMessages,
  declareNames,
  humanAttributeName,
  type ErrorAttributeName,
  type ErrorMessages,
  type LocaleOption,
} from "./error-messages.ts";
import type { LocaleFiles } from "./locale-files.ts";
import { localeFor } from "./accept-language.ts";
import type { AbstractModelClass, ModelClass } from "./model.ts";
import { ReadonlyMarks } from "./readonly-marks.ts";

/**
 * The statics every Model has for its error messages and the languages they're in.
 * @unnamed
 */
export abstract class LocalizedStatics extends ReadonlyMarks {
  /**
   * The language error messages read in outside `withLocale`, and that an `errorMessages` call
   * without a `locale` declares (`static override defaultLocale = "pl"`), as a BCP 47 tag; English
   * (`"en"`) unless set. Usually set on the app's base class (#214, #211).
   */
  static defaultLocale = "en";
  /**
   * The app's locale files, by locale (`static override locales = { en, pl }`): JSON whose `arbor`
   * key holds messages for every Model, and each Model's attribute names and messages by its
   * `modelName` in camelCase. They rank below the `errorMessages` calls of the class they belong
   * to, and are checked when a Model is first used (#856).
   */
  static locales: LocaleFiles | undefined;

  /** An attribute's name as error messages show it: from `humanAttributeNames`, or "Created at". */
  static humanAttributeName(attribute: string): string {
    return humanAttributeName(this as ModelClass, attribute);
  }

  /**
   * Error messages in place of the built-in ones, by type (`blank`, or a type of your own), and
   * under `attributes` by attribute and type. A Model's own win over those of the classes it
   * extends, the app's base class's included; a later call's over an earlier one's (#88).
   */
  static errorMessages<C extends AbstractModelClass>(
    this: C,
    messages: ErrorMessages<ErrorAttributeName<InstanceType<C>>>,
    { locale }: LocaleOption = {},
  ): void {
    declareMessages(this, messages as ErrorMessages, locale);
  }

  /**
   * Attribute names as error messages show them, in place of the name made from the attribute
   * ("createdAt" → "Created at"): `{ createdAt: "Signed up" }`. A Model's own win over those of
   * the classes it extends (#88).
   */
  static humanAttributeNames<C extends AbstractModelClass>(
    this: C,
    names: { readonly [K in ErrorAttributeName<InstanceType<C>>]?: string },
    { locale }: LocaleOption = {},
  ): void {
    declareNames(this, names as Readonly<Record<string, string>>, locale);
  }

  /**
   * The locale a request's `Accept-Language` header chooses, among those this class has: its
   * `defaultLocale`, its `locales` files', and those its `errorMessages` and `humanAttributeNames`
   * calls name, and those of the classes it extends. The header's languages are tried by weight,
   * each matched exactly, then by its language (`pt-BR` → `pt`), then by another region of it
   * (`pt` → `pt-BR`); without a match, it's the default locale. Takes a Request, the header's
   * text or `null`, and never throws (#857).
   */
  static localeFor(request: Request | string | null | undefined): string {
    return localeFor(this, request);
  }
}
