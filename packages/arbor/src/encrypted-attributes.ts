// Encrypted attributes (#651): `ssn: { encrypted: true }`, kept as ciphertext in its column and read as plain text.
import { decryptText, type EncryptionMode, encryptText } from "./encryption-cipher.ts";
import { type EncryptingModel, encryptionKeysOf } from "./encryption-keys.ts";

/** Whether an attribute's `encrypted` is well formed: a boolean. */
export function isEncryptedOption(value: unknown): boolean {
  return typeof value === "boolean";
}

/** One encrypted attribute's cells: its text encrypted as its column holds it, and decrypted. */
export class AttributeEncryption {
  readonly #model: EncryptingModel;
  readonly #mode: EncryptionMode = "random";

  constructor(model: EncryptingModel) {
    this.#model = model;
  }

  /** `stored`, the attribute's stored form, as its column holds it; NULL stays NULL. */
  encrypt(stored: unknown): unknown {
    if (stored === null) return null;
    return encryptText(stored as string, encryptionKeysOf(this.#model)[0]!, this.#mode);
  }

  /** A cell's text, the attribute's stored form; NULL stays NULL. */
  decrypt(cell: unknown): unknown {
    if (cell === null || cell === undefined) return cell;
    return typeof cell === "string" ? decryptText(cell, encryptionKeysOf(this.#model)) : undefined;
  }
}
