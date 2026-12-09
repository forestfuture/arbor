import { Model } from "@forestfuture/arbor";
import { schema } from "../db/schema";

export abstract class ApplicationRecord extends Model {
  static override schema = schema;

  static {
    // Messages and names for every Model, in place of the built-in English:
    this.errorMessages({
      tooShort: {
        one: "needs at least 1 character",
        other: "needs at least %{count} characters",
      },
    });
    this.humanAttributeNames({ createdAt: "Added on" });

    // The same in Polish, for requests withLocale("pl", …) runs:
    this.errorMessages(
      {
        tooShort: {
          one: "musi mieć co najmniej 1 znak",
          few: "musi mieć co najmniej %{count} znaki",
          many: "musi mieć co najmniej %{count} znaków",
          other: "musi mieć co najmniej %{count} znaku",
        },
      },
      { locale: "pl" },
    );
    this.humanAttributeNames({ name: "Nazwa", createdAt: "Dodano" }, { locale: "pl" });
  }
}
