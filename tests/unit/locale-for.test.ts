// Choosing a request's locale from its Accept-Language header, among the locales an app has (#857).
import { describe, expect, test } from "vite-plus/test";
import { Model } from "../../packages/arbor/src/index.ts";

/** An app in English, with Polish and Brazilian Portuguese files, and German and Canadian French in code. */
class ApplicationRecord extends Model {
  static override locales = { pl: {}, "pt-BR": {} };

  static {
    this.errorMessages({ blank: "ist erforderlich" }, { locale: "de" });
    this.humanAttributeNames({ name: "Nom" }, { locale: "fr-CA" });
  }
}

describe("the locale a request's Accept-Language header chooses", () => {
  test("the language with the highest weight that the app has is chosen", () => {
    expect(ApplicationRecord.localeFor("de;q=0.5, pl;q=0.9")).toBe("pl");
  });

  test("of two languages with the same weight, the one written first is chosen", () => {
    expect(ApplicationRecord.localeFor("de;q=0.8, pl;q=0.8")).toBe("de");
  });

  test("a locale with a region matches the app's locale for its language", () => {
    expect(ApplicationRecord.localeFor("pl-PL")).toBe("pl");
  });

  test("a language matches the app's locale for it with a region", () => {
    expect(ApplicationRecord.localeFor("pt")).toBe("pt-BR");
  });

  test("a locale matches the app's locale for its language with another region", () => {
    expect(ApplicationRecord.localeFor("pt-PT")).toBe("pt-BR");
  });

  test("a weaker match on the first choice wins over an exact match on a later one", () => {
    expect(ApplicationRecord.localeFor("pt-PT, de;q=0.9")).toBe("pt-BR");
  });

  test("a language with a weight of 0 is never chosen", () => {
    expect(ApplicationRecord.localeFor("pl-PL, pl;q=0")).toBe("en");
  });

  test("a language with a weight of 0 refuses its regions as well as itself", () => {
    expect(ApplicationRecord.localeFor("pt-PT, pt;q=0")).toBe("en");
  });

  test("a weight the header's grammar doesn't allow skips its entry", () => {
    expect(
      ApplicationRecord.localeFor("pl;q=1e-1, de;q=0x1, pt;q=.5, fr-CA;q=0.12345, pl;q=0.2"),
    ).toBe("pl");
  });

  test("an entry with two weights is skipped", () => {
    expect(ApplicationRecord.localeFor("pl;q=0.9;q=0.1, de;q=0.5")).toBe("de");
  });

  test("an entry with a parameter other than its weight is skipped", () => {
    expect(ApplicationRecord.localeFor("pl;level=1, de;q=0.5")).toBe("de");
  });

  test("a wildcard chooses the default locale at its weight", () => {
    expect(ApplicationRecord.localeFor("*;q=0.9, pl;q=0.8")).toBe("en");
  });

  test("a header with no language the app has gives the default locale", () => {
    expect(ApplicationRecord.localeFor("ja, ko;q=0.5")).toBe("en");
  });

  test("an empty header gives the default locale", () => {
    expect(ApplicationRecord.localeFor("")).toBe("en");
  });

  test("no header gives the default locale", () => {
    expect(ApplicationRecord.localeFor(null)).toBe("en");
  });

  test("a malformed entry is skipped, and the rest are used", () => {
    expect(ApplicationRecord.localeFor("!!!, pl;q=abc, ;;, de;q=2, fr-CA;q=0.3")).toBe("fr-CA");
  });

  test("a tag matches in any case, and the app's locale is given in canonical case", () => {
    expect(ApplicationRecord.localeFor("PT-br")).toBe("pt-BR");
  });

  test("a Request's Accept-Language header is read", () => {
    const request = new Request("https://example.com/", { headers: { "Accept-Language": "de" } });

    expect(ApplicationRecord.localeFor(request)).toBe("de");
  });

  test("a Request without the header gives the default locale", () => {
    expect(ApplicationRecord.localeFor(new Request("https://example.com/"))).toBe("en");
  });
});

describe("the locales an app has", () => {
  test("a base class's locales come before those of a class extending it", () => {
    class SpanishRecord extends Model {
      static {
        this.humanAttributeNames({ name: "Nombre" }, { locale: "es-AR" });
      }
    }
    class Customer extends SpanishRecord {
      static {
        this.errorMessages({ blank: "es obligatorio" }, { locale: "es-MX" });
      }
    }

    expect(Customer.localeFor("es")).toBe("es-AR");
  });

  test("a default locale this runtime lacks is still the one without a match", () => {
    class MisnamedRecord extends Model {
      static override defaultLocale = "en_US";
      static override locales = { pl: {} };
    }

    expect(MisnamedRecord.localeFor(null)).toBe("en_US");
  });

  test("a Model has the locales its own calls name, beside its base class's", () => {
    class Product extends ApplicationRecord {
      static {
        this.errorMessages({ blank: "è obbligatorio" }, { locale: "it" });
      }
    }

    expect(Product.localeFor("it")).toBe("it");
  });

  test("the base class doesn't have the locales of a Model's own calls", () => {
    class Order extends ApplicationRecord {
      static {
        this.errorMessages({ blank: "è obbligatorio" }, { locale: "it" });
      }
    }
    void Order;

    expect(ApplicationRecord.localeFor("it")).toBe("en");
  });

  test("the default locale is one, in canonical case", () => {
    class BritishRecord extends Model {
      static override defaultLocale = "EN-gb";
    }

    expect(BritishRecord.localeFor("en")).toBe("en-GB");
  });

  test("of several regions of a language, the default locale's is chosen first", () => {
    class BritishRecord extends Model {
      static override defaultLocale = "en-GB";
      static override locales = { "en-US": {} };
    }

    expect(BritishRecord.localeFor("en-AU")).toBe("en-GB");
  });

  test("of several regions of a language, none the default locale's, the first declared is chosen", () => {
    class SpanishRecord extends Model {
      static override locales = { "es-MX": {}, "es-ES": {} };
    }

    expect(SpanishRecord.localeFor("es")).toBe("es-MX");
  });
});
