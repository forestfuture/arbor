// Any Accept-Language header (#857): `localeFor` gives one of the app's locales, and never throws.
import * as fc from "fast-check";
import { describe, expect, test } from "vite-plus/test";
import { Model } from "../../packages/arbor/src/index.ts";
import { PURE_RUNS } from "../support/properties.ts";

class ApplicationRecord extends Model {
  static override locales = { pl: {}, "pt-BR": {} };

  static {
    this.errorMessages({ blank: "ist erforderlich" }, { locale: "de" });
  }
}

const appLocales = ["en", "pl", "pt-BR", "de"];

/** Any character, often one of the header's own punctuation, a letter of a tag or a digit. */
const headerChar = fc.oneof(
  fc.constantFrom(
    ",",
    ";",
    "=",
    "q",
    "*",
    "-",
    " ",
    ".",
    "0",
    "1",
    "p",
    "l",
    "t",
    "B",
    "R",
    "d",
    "e",
  ),
  fc.string({ unit: "binary", minLength: 1, maxLength: 1 }),
);

/** Any header text, often near a well-formed one. */
const anyHeader = fc.oneof(
  fc.string({ unit: headerChar }),
  fc
    .array(
      fc.tuple(
        fc.constantFrom("pl", "pt", "pt-PT", "de-AT", "en", "*", "ja", "x-", ""),
        fc.option(fc.constantFrom("0", "1", "0.5", "0.999", "1.0", "-1", "2", "abc", "")),
      ),
      { maxLength: 6 },
    )
    .map((entries) =>
      entries.map(([tag, weight]) => (weight === null ? tag : `${tag};q=${weight}`)).join(", "),
    ),
);

describe("any Accept-Language header", () => {
  test("gives one of the app's locales, without throwing", async () => {
    await fc.assert(
      fc.property(anyHeader, (header) => {
        expect(appLocales).toContain(ApplicationRecord.localeFor(header));
      }),
      PURE_RUNS,
    );
  });
});
