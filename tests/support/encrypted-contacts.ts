/* oxlint-disable typescript/no-unsafe-declaration-merging -- each interface stands in for the
   declarations arbor schema generates, which merge from another file: the accessors they
   type are defined when the Model's attributes resolve. */
// The Models the encrypted attributes' tests share (#651): one table of contacts, read with its key, while that key is rotated, and as it's stored.
import {
  belongsTo,
  defineType,
  type EncryptionEnv,
  type EncryptionKeys,
  Model,
  type TableAttributes,
} from "../../packages/arbor/src/index.ts";
import { d1 } from "../../packages/arbor/src/adapters/d1/index.ts";

// A generated schema, as `arbor schema` writes it, for Models built on it.
const contacts = {
  id: { type: "integer", null: false },
  name: "string",
  email: "string",
  ssn: "string",
  address: "string",
  updatedAt: "datetime",
} as const;

const remarks = {
  id: { type: "integer", null: false },
  body: "string",
  userId: "integer",
} as const;

const schema = {
  adapter: d1({ binding: "DB" }),
  tables: {
    contacts: { attributes: contacts, primaryKey: "id" },
    remarks: { attributes: remarks, primaryKey: "id" },
  },
  models: {
    Contact: "contacts",
    RotatedContact: "contacts",
    PlainContact: "contacts",
    ContactWithAddress: "contacts",
    MigratingContact: "contacts",
    RetiredKeyContact: "contacts",
    LabeledContact: "contacts",
    RelabelingContact: "contacts",
    Remark: "remarks",
  },
} as const;

export const encryptionKey = "an-encryption-key-of-at-least-32-bytes";
const newKey = "a-newer-encryption-key-of-32-bytes-or-more";

abstract class ApplicationRecord extends Model {
  static override schema = schema;
  static override encryptionKey(_env: EncryptionEnv): EncryptionKeys {
    return encryptionKey;
  }
}

/** A contact whose `ssn` is encrypted differently each time, and its `email` the same way. */
export class Contact extends ApplicationRecord {
  static override attributes = {
    ssn: { encrypted: true },
    email: { encrypted: { deterministic: true } },
  } as const;
}
export interface Contact extends TableAttributes<typeof contacts, (typeof Contact)["attributes"]> {}

/** A contact in its rotation's first deploy: the newer key is known, and the older one still encrypts. */
export class StagedContact extends Contact {
  static override encryptionKey() {
    return [encryptionKey, newKey];
  }
}

/** A contact once its key is rotated: new values take the newer key, and the older one still decrypts. */
export class RotatedContact extends Contact {
  static override encryptionKey() {
    return [newKey, undefined, encryptionKey];
  }
}

/** A contact whose newer key is listed first, but was never set. */
export class UnsetKeyContact extends Contact {
  static override encryptionKey() {
    return [undefined, encryptionKey];
  }
}

/** A contact once its rotation is finished, and the older key is gone. */
export class RetiredKeyContact extends Contact {
  static override encryptionKey() {
    return newKey;
  }
}

/** A contact whose older rows were written before it was encrypted. */
export class MigratingContact extends ApplicationRecord {
  static override table = "contacts";
  static override attributes = {
    ssn: { encrypted: { allowUnencrypted: true } },
    email: { encrypted: { deterministic: true, allowUnencrypted: true } },
  } as const;
}
export interface MigratingContact extends TableAttributes<
  typeof contacts,
  (typeof MigratingContact)["attributes"]
> {}

/** A contact whose `ssn` and `email` each have a key of their own (#1005), and whose `name` shares `email`'s. */
export class LabeledContact extends ApplicationRecord {
  static override table = "contacts";
  static override attributes = {
    ssn: { encrypted: { context: "contacts.ssn" } },
    email: { encrypted: { deterministic: true, context: "contacts.email" } },
    name: { encrypted: { deterministic: true, context: "contacts.email" } },
  } as const;
}
export interface LabeledContact extends TableAttributes<
  typeof contacts,
  (typeof LabeledContact)["attributes"]
> {}

/** A contact given contexts once it had rows: new values take them, and the older ones are still read. */
export class RelabelingContact extends ApplicationRecord {
  static override table = "contacts";
  static override attributes = {
    ssn: { encrypted: { context: ["contacts.ssn", null] } },
    email: { encrypted: { deterministic: true, context: ["contacts.email", null] } },
  } as const;
}
export interface RelabelingContact extends TableAttributes<
  typeof contacts,
  (typeof RelabelingContact)["attributes"]
> {}

/** The same, while its key is rotated too. */
export class RelabelingRotatedContact extends RelabelingContact {
  static override encryptionKey() {
    return [newKey, encryptionKey];
  }
}

/** An address, kept as JSON text. */
const address = defineType({
  storedAs: "string",
  cast: (input) => input as { city: string },
  serialize: (value) => JSON.stringify(value),
  deserialize: (text) => JSON.parse(text) as { city: string },
});

/** A contact whose address is a custom type, encrypted as its JSON text. */
export class ContactWithAddress extends ApplicationRecord {
  static override table = "contacts";
  static override attributes = { address: { type: address, encrypted: true } } as const;
}
export interface ContactWithAddress extends TableAttributes<
  typeof contacts,
  (typeof ContactWithAddress)["attributes"]
> {}

/** The same table's rows, as they're stored. */
export class PlainContact extends ApplicationRecord {
  static override table = "contacts";
}
export interface PlainContact extends TableAttributes<typeof contacts> {}

/** A remark by a contact, to join its author from. */
export class Remark extends ApplicationRecord {
  author = belongsTo(Contact, { foreignKey: "userId" });
}
export interface Remark extends TableAttributes<typeof remarks> {}
