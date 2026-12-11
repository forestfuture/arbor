// Error messages and attribute names from a JSON file per locale, registered with `static locales` (#856).
import { describe, expect, test } from "vite-plus/test";
import {
  InvalidModel,
  Model,
  withLocale,
  type LocaleFile,
} from "../../packages/arbor/src/index.ts";
import { connect, d1 } from "../../packages/arbor/src/adapters/d1/index.ts";
import en from "./fixtures/locales/en.json";
import pl from "./fixtures/locales/pl.json";

// No D1 needed: none of these validations asks it anything.
const db = connect({} as never);

const attributes = { id: "integer", name: "string", sku: "string", price: "integer" } as const;

class ApplicationRecord extends Model {
  static override locales = { en, pl };
}

class Product extends ApplicationRecord.define(attributes) {
  static override table = "products";

  static {
    this.validates("name", { presence: true });
    this.validates("sku", { presence: true });
  }
}

/** A Product on sale: it has no part of its own in the files, so it reads Product's. */
class SaleProduct extends Product {}

/** A model's record with no name and no SKU, once validated. */
async function blankRecord(model: typeof Product) {
  const record = db.model(model).build({});
  await record.isValid();
  return record;
}

describe("messages from a locale file", () => {
  test("a file's messages and attribute names read in its locale inside withLocale", async () => {
    const product = await blankRecord(Product);

    expect(await withLocale("pl", () => product.errors.fullMessages())).toEqual([
      "Nazwa nie może być pusta",
      "Kod nie może być puste",
    ]);
  });

  test("outside withLocale, the default locale's file is read", async () => {
    const product = await blankRecord(Product);

    expect(product.errors.fullMessages()).toEqual(["Name is required", "Sku is required"]);
  });

  test("a message with a count reads in the plural form its locale's rules choose", async () => {
    const product = db.model(Product).build({});
    product.errors.add("name", { type: "tooShort", count: 3 });
    product.errors.add("sku", { type: "tooShort", count: 5 });

    expect(await withLocale("pl", () => product.errors.fullMessages())).toEqual([
      "Nazwa jest za krótkie (minimum to 3 znaki)",
      "Kod jest za krótkie (minimum to 5 znaków)",
    ]);
  });

  test("a class without a part of its own in the file reads the part of the Model it extends", async () => {
    const product = await blankRecord(SaleProduct);

    expect(await withLocale("pl", () => product.errors.fullMessages())).toEqual([
      "Nazwa nie może być pusta",
      "Kod nie może być puste",
    ]);
  });

  test("a file's keys outside arbor are left to the app", async () => {
    class GreetingRecord extends Model {
      static override locales = { pl: { greeting: "Cześć" } };
    }
    class Note extends GreetingRecord.define(attributes) {
      static override table = "notes";

      static {
        this.validates("name", { presence: true });
      }
    }
    const note = db.model(Note).build({});
    await note.isValid();

    expect(await withLocale("pl", () => note.errors.fullMessages())).toEqual([
      "Name can't be blank",
    ]);
  });

  /** A book with no name, once validated, whose base class registers `locales`. */
  async function namelessBook(locales: Record<string, LocaleFile>) {
    abstract class BookRecord extends Model {
      static override locales = locales;
    }
    class Book extends BookRecord.define(attributes) {
      static override table = "books";

      static {
        this.validates("name", { presence: true });
      }
    }
    const book = db.model(Book).build({});
    await book.isValid();
    return book;
  }

  const portuguese: LocaleFile = { arbor: { messages: { blank: "não pode ficar em branco" } } };

  test("a file's locale is read in its canonical case", async () => {
    const book = await namelessBook({ "pt-br": portuguese });

    expect(await withLocale("pt-BR", () => book.errors.get("name"))).toEqual([
      "não pode ficar em branco",
    ]);
  });

  test("a file for a language serves each of its regions", async () => {
    const book = await namelessBook({ pt: portuguese });

    expect(await withLocale("pt-PT", () => book.errors.get("name"))).toEqual([
      "não pode ficar em branco",
    ]);
  });
});

describe("how a file ranks against errorMessages calls", () => {
  const ranked: LocaleFile = {
    arbor: {
      messages: { invalid: "z plików", present: "z plików", accepted: "z plików" },
      attributes: { id: "Identyfikator z plików", name: "Nazwa z plików", price: "Cena z plików" },
      models: {
        widget: {
          attributes: { name: "Nazwa z pliku", sku: "Kod z pliku" },
          messages: { accepted: "z części Widgetu", even: "z części Widgetu" },
        },
      },
    },
  };

  class RankedRecord extends Model {
    static override locales = { pl: ranked };

    static {
      this.errorMessages(
        { invalid: "z klasy bazowej", accepted: "z klasy bazowej" },
        { locale: "pl" },
      );
      this.humanAttributeNames({ price: "Cena z klasy bazowej" }, { locale: "pl" });
    }
  }

  class Widget extends RankedRecord.define(attributes) {
    static override table = "widgets";

    static {
      this.errorMessages({ even: "z Widgetu" }, { locale: "pl" });
      this.humanAttributeNames({ sku: "Kod Widgetu" }, { locale: "pl" });
    }
  }

  /** The message a Widget's name reads for `type`, in Polish. */
  async function polishMessage(type: string) {
    const widget = db.model(Widget).build({});
    widget.errors.add("name", { type });
    return await withLocale("pl", () => widget.errors.get("name")[0]);
  }

  test("a Model's own errorMessages call wins over its part of the file", async () => {
    expect(await polishMessage("even")).toBe("z Widgetu");
  });

  test("a Model's part of the file wins over its base class's calls", async () => {
    expect(await polishMessage("accepted")).toBe("z części Widgetu");
  });

  test("a base class's calls win over the file's messages for every Model", async () => {
    expect(await polishMessage("invalid")).toBe("z klasy bazowej");
  });

  test("the file's messages for every Model are read where no class has one", async () => {
    expect(await polishMessage("present")).toBe("z plików");
  });

  /** A Widget's name for `attribute` in Polish, as its messages show it. */
  async function polishName(attribute: "id" | "name" | "price") {
    db.model(Widget).build({}); // its first use, which checks its files
    return await withLocale("pl", () => Widget.humanAttributeName(attribute));
  }

  test("the file's attribute names for every Model are read where no class names the attribute", async () => {
    expect(await polishName("id")).toBe("Identyfikator z plików");
  });

  test("a base class's humanAttributeNames call wins over the file's names for every Model", async () => {
    expect(await polishName("price")).toBe("Cena z klasy bazowej");
  });

  test("a Model's part of the file names an attribute over the file's names for every Model", async () => {
    expect(await polishName("name")).toBe("Nazwa z pliku");
  });

  test("a class extending a Model that sets modelName reads the Model's part below the Model's calls", async () => {
    class Gizmo extends RankedRecord.define(attributes) {
      static override table = "gizmos";
      static override modelName = "Widget";

      static {
        this.errorMessages({ accepted: "z Gizmo" }, { locale: "pl" });
      }
    }
    class SaleGizmo extends Gizmo {}
    const gizmo = db.model(SaleGizmo).build({});
    gizmo.errors.add("name", { type: "accepted" });

    expect(await withLocale("pl", () => gizmo.errors.get("name"))).toEqual(["z Gizmo"]);
  });

  test("a Model's humanAttributeNames call wins over its part of the file", async () => {
    const widget = db.model(Widget).build({});
    widget.errors.add("name", { type: "present" });
    widget.errors.add("sku", { type: "present" });

    expect(await withLocale("pl", () => widget.errors.fullMessages())).toEqual([
      "Nazwa z pliku z plików",
      "Kod Widgetu z plików",
    ]);
  });
});

describe("a locale file's type", () => {
  test("refuses plural forms without other", () => {
    // @ts-expect-error -- a message's plural forms need "other"
    const formless: LocaleFile = { arbor: { messages: { tooShort: { one: "x" } } } };
    void formless;
  });
});

describe("a locale file is checked when a Model is first used", () => {
  /** A fresh Model whose base class registers `locales`, for each check's own first use. */
  function modelWith(locales: unknown, schema?: unknown) {
    abstract class CheckedRecord extends Model {
      static override locales = locales as Record<string, LocaleFile>;
      static override schema = schema as never;
    }
    class Product extends CheckedRecord.define(attributes) {
      static override table = "products";
    }
    return Product;
  }

  /** Builds a record of `model`, its first use, as a function to expect a throw from. */
  function useFirst(model: ReturnType<typeof modelWith>) {
    return () => db.model(model).build({});
  }

  test("an attribute the Model doesn't have, in its part of the file, is InvalidModel", () => {
    const model = modelWith({
      pl: { arbor: { models: { product: { attributes: { nmae: "Nazwa" } } } } },
    });

    expect(useFirst(model)).toThrow(
      new InvalidModel(
        "Product's locales \"pl\": arbor.models.product.attributes.nmae isn't one of Product's attributes or associations; name them exactly",
      ),
    );
  });

  test("an attribute the Model doesn't have, in its part's messages, is InvalidModel", () => {
    const model = modelWith({
      pl: {
        arbor: { models: { product: { messages: { attributes: { nmae: { blank: "x" } } } } } },
      },
    });

    expect(useFirst(model)).toThrow(
      new InvalidModel(
        "Product's locales \"pl\": arbor.models.product.messages.attributes.nmae isn't one of Product's attributes or associations; name them exactly",
      ),
    );
  });

  test("a Model the schema doesn't have is InvalidModel", () => {
    const schema = {
      adapter: d1({ binding: "DB" }),
      tables: {},
      models: { Product: "products", LineItem: "line_items" },
    };
    const model = modelWith({ pl: { arbor: { models: { prodcut: {}, lineItem: {} } } } }, schema);

    expect(useFirst(model)).toThrow(
      new InvalidModel(
        'Product\'s locales "pl": arbor.models.prodcut isn\'t one of the schema\'s Models; name each by its modelName in camelCase, such as "product" or "lineItem"',
      ),
    );
  });

  test("without a schema, a file's Model names aren't checked", () => {
    const model = modelWith({ pl: { arbor: { models: { prodcut: {} } } } });

    expect(useFirst(model)).not.toThrow();
  });

  test("a locale this runtime has no plural rules for is InvalidModel", () => {
    const model = modelWith({ "not a tag!": { arbor: {} } });

    expect(useFirst(model)).toThrow(
      new InvalidModel(
        'Product\'s locales "not a tag!" isn\'t a language this runtime has plural rules for; use a BCP 47 tag such as "pl" or "pt-BR"',
      ),
    );
  });

  test("a message that isn't text or plural forms is InvalidModel", () => {
    const model = modelWith({ pl: { arbor: { messages: { blank: 5 } } } });

    expect(useFirst(model)).toThrow(
      new InvalidModel(
        'Product\'s locales "pl": arbor.messages.blank isn\'t a message; give its text, or its plural forms with "other"',
      ),
    );
  });

  test("a plural form no language has is InvalidModel", () => {
    const model = modelWith({
      pl: { arbor: { messages: { tooShort: { one: "x", lots: "y", other: "z" } } } },
    });

    expect(useFirst(model)).toThrow(
      new InvalidModel(
        "Product's locales \"pl\": arbor.messages.tooShort.lots isn't a plural form; use zero, one, two, few, many or other, each with its text",
      ),
    );
  });

  test("an attribute name that isn't text is InvalidModel", () => {
    const model = modelWith({
      pl: { arbor: { models: { product: { attributes: { name: ["Nazwa"] } } } } },
    });

    expect(useFirst(model)).toThrow(
      new InvalidModel("Product's locales \"pl\": arbor.models.product.attributes.name isn't text"),
    );
  });

  test("an attribute name for every Model that isn't text is InvalidModel", () => {
    const model = modelWith({ pl: { arbor: { attributes: { name: 3 } } } });

    expect(useFirst(model)).toThrow(
      new InvalidModel("Product's locales \"pl\": arbor.attributes.name isn't text"),
    );
  });

  test("an arbor key that isn't an object is InvalidModel", () => {
    const model = modelWith({ pl: { arbor: "nie" } });

    expect(useFirst(model)).toThrow(
      new InvalidModel("Product's locales \"pl\": arbor isn't an object"),
    );
  });

  test("two locales the same but for case are InvalidModel", () => {
    const model = modelWith({ "pt-br": { arbor: {} }, "pt-BR": { arbor: {} } });

    expect(useFirst(model)).toThrow(
      new InvalidModel(
        'Product\'s locales give "pt-BR" twice, as "pt-br" and "pt-BR"; give it once',
      ),
    );
  });

  test("locales that aren't files by locale are InvalidModel", () => {
    const model = modelWith([pl]);

    expect(useFirst(model)).toThrow(
      new InvalidModel(
        "Product's locales isn't an object of files by locale: give `static locales = { en, pl }`",
      ),
    );
  });
});
