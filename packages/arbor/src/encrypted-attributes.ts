// Encrypted attributes (#651): `ssn: { encrypted: true }`, kept as ciphertext in its column and read as plain text.
import { decryptText, type EncryptionMode, encryptText, modeOf } from "./encryption-cipher.ts";
import { type EncryptingModel, encryptionKeysOf } from "./encryption-keys.ts";
import { DecryptionFailed } from "./errors.ts";

/** `encrypted`'s options. */
export interface EncryptedOptions {
  /**
   * Encrypts a value the same way each time, so conditions can match it, at the cost of showing
   * which rows hold equal values. Without it, each time differs, and only `null` can be matched.
   */
  readonly deterministic?: boolean;
}

/** Whether an attribute's `encrypted` is well formed: `true`, `false`, or its options. */
export function isEncryptedOption(value: unknown): boolean {
  if (typeof value === "boolean") return true;
  if (typeof value !== "object" || value === null || Array.isArray(value)) return false;
  return Object.entries(value).every(
    ([key, each]) => key === "deterministic" && (each === undefined || typeof each === "boolean"),
  );
}

/**
 * How a spec's attribute is encrypted: `"random"`, `"deterministic"`, or `never` when it isn't.
 * @unnamed
 */
export type EncryptedAs<S> = S extends { encrypted: infer E }
  ? E extends true
    ? "random"
    : E extends { deterministic: true }
      ? "deterministic"
      : E extends object
        ? "random"
        : never
  : never;

/** How an attribute declared `encrypted` is encrypted, or undefined when it isn't. */
export function encryptionModeOf(
  encrypted: boolean | EncryptedOptions | undefined,
): EncryptionMode | undefined {
  if (encrypted === undefined || encrypted === false) return undefined;
  return encrypted !== true && encrypted.deterministic === true ? "deterministic" : "random";
}

/** One encrypted attribute's cells: its text encrypted as its column holds it, and decrypted. */
export class AttributeEncryption {
  readonly #model: EncryptingModel;
  readonly #name: string;
  readonly #mode: EncryptionMode;

  constructor(model: EncryptingModel, name: string, mode: EncryptionMode) {
    this.#model = model;
    this.#name = name;
    this.#mode = mode;
  }

  /** `stored`, the attribute's stored form, as its column holds it; NULL stays NULL. */
  encrypt(stored: unknown): unknown {
    if (stored === null) return null;
    return encryptText(stored as string, encryptionKeysOf(this.#model)[0]!, this.#mode);
  }

  /**
   * The cells a row holding `stored` may have: its ciphertext under each key, so a condition finds
   * rows written before and after a rotation.
   */
  cellsHolding(stored: unknown): readonly unknown[] {
    if (stored === null) return [null];
    return encryptionKeysOf(this.#model).map((key) =>
      encryptText(stored as string, key, this.#mode),
    );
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
