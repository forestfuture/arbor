import { ApplicationRecord } from "./application-record.ts";

/** An author as an app that checks its input declares one, on the same table as `Author`. */
export class ValidatedAuthor extends ApplicationRecord {
  static override table = "authors";

  static {
    this.validates("name", { presence: true, length: { maximum: 100 } });
    this.validates("email", { presence: true, format: /^[^@\s]+@[^@\s]+$/ });

    this.beforeValidation((author) => {
      author.email = author.email.trim().toLowerCase();
    });
    this.beforeSave((author) => {
      author.name = author.name.trim();
    });
  }
}
