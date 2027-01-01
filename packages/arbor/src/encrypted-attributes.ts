// Encrypted attributes (#651): `ssn: { encrypted: true }`, kept as ciphertext in its column and read as plain text.
import { decryptText, type EncryptionMode, encryptText, modeOf } from "./encryption-cipher.ts";
import { type EncryptingModel, encryptionKeysOf } from "./encryption-keys.ts";
import { DecryptionFailed } from "./errors.ts";

/** Whether an attribute's `encrypted` is well formed: a boolean. */
export function isEncryptedOption(value: unknown): boolean {
  return typeof value === "boolean";
}

/** One encrypted attribute's cells: its text encrypted as its column holds it, and decrypted. */
export class AttributeEncryption {
  readonly #model: EncryptingModel;
  readonly #name: string;
  readonly #mode: EncryptionMode = "random";

  constructor(model: EncryptingModel, name: string) {
    this.#model = model;
    this.#name = name;
  }

  /** `stored`, the attribute's stored form, as its column holds it; NULL stays NULL. */
  encrypt(stored: unknown): unknown {
    if (stored === null) return null;
    return encryptText(stored as string, encryptionKeysOf(this.#model)[0]!, this.#mode);
  }

  /** A cell's text, the attribute's stored form; NULL stays NULL, and `DecryptionFailed` for any other cell no key decrypts. */
  decrypt(cell: unknown): unknown {
    if (cell === null || cell === undefined) return cell;
    if (typeof cell !== "string" || modeOf(cell) === undefined) throw this.#notEncrypted();
    const text = decryptText(cell, encryptionKeysOf(this.#model));
    if (text !== undefined) return text;
    throw new DecryptionFailed(
      `${this.#model.name}: no encryption key decrypts "${this.#name}"; was the key that encrypted it removed from encryptionKey?`,
    );
  }

  #notEncrypted(): DecryptionFailed {
    return new DecryptionFailed(
      `${this.#model.name}: "${this.#name}" holds a value that isn't encrypted; encrypt the rows written before it was, with allowUnencrypted until they are`,
    );
  }
}
