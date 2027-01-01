import { ApplicationRecord } from "./application-record";

export class User extends ApplicationRecord {
  static override attributes = {
    ssn: { encrypted: true }, // a different ciphertext each time
    email: { encrypted: { deterministic: true } }, // the same one, so it can be queried
  } as const;

  // toJSON() sends an encrypted attribute as plain text, unless it's hidden.
  static override hiddenAttributes = ["ssn"];

  static {
    this.normalizes("email", { with: (email) => email.trim().toLowerCase() });
  }
}
