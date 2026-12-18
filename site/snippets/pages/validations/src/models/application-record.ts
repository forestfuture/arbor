import { Model } from "@forestfuture/arbor";
import { schema } from "../db/schema";
import pl from "../locales/pl.json";

export abstract class ApplicationRecord extends Model {
  static override schema = schema;
  // Messages and names in Polish, for requests withLocale("pl", …) runs:
  static override locales = { pl };

  static {
    // Messages and names for every Model, in place of the built-in English:
    this.errorMessages({
      tooShort: {
        one: "needs at least 1 character",
        other: "needs at least %{count} characters",
      },
    });
    this.humanAttributeNames({ createdAt: "Added on" });
  }
}
