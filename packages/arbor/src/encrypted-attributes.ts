// Encrypted attributes (#651): `ssn: { encrypted: true }`, kept as ciphertext in its column and read as plain text.
import {
  type CipherKey,
  decryptText,
  type EncryptionMode,
  encryptText,
  isLikeCiphertext,
  modeOf,
} from "./encryption-cipher.ts";
import { type EncryptingModel, encryptionKeysOf } from "./encryption-keys.ts";
import { DecryptionFailed } from "./errors.ts";

/** `encrypted`'s options. */
export interface EncryptedOptions {
  /**
   * Encrypts a value the same way each time, so conditions can match it, at the cost of showing
   * which rows hold equal values. Without it, each time differs, and only `null` can be matched.
   */
  readonly deterministic?: boolean;
  /**
   * Reads plain text in the column as it is, and matches it, while the rows written before the
   * attribute was encrypted are (`record.encrypt()`). Without it, plain text throws
   * `DecryptionFailed`. Writes are always encrypted.
   */
  readonly allowUnencrypted?: boolean;
  /**
   * A name of the app's own, such as `"users.ssn"`, of up to 200 characters, that gives the attribute its own key (#1005), so
   * a ciphertext copied from another column doesn't decrypt in its. Attributes with the same one
   * share a key. Keep it when the table or column is renamed: rows depend on it.
   *
   * To change it, or to add one to an attribute that has rows, list the one in use first, then the
   * older one, `null` for none, until `encrypt()` was called on each record.
   */
  readonly context?: string | readonly (string | null)[];
}

/** Whether each of `encrypted`'s options is well formed. */
const optionRules: Readonly<Record<keyof EncryptedOptions, (value: unknown) => boolean>> = {
  deterministic: (value) => typeof value === "boolean",
  allowUnencrypted: (value) => typeof value === "boolean",
  context: (value) =>
    isContext(value) ||
    (Array.isArray(value) &&
      value.length > 0 &&
      value.every((each) => each === null || isContext(each))),
};

/**
 * 1 to 200 characters, as HKDF takes 1,024 bytes of `info` in Node. Not half of one (a lone
 * surrogate): in UTF-8 they're all U+FFFD, so two contexts would give one key.
 */
const contextForm = /^\P{Surrogate}{1,200}$/u;

function isContext(value: unknown): boolean {
  return typeof value === "string" && contextForm.test(value);
}

/** Whether an attribute's `encrypted` is well formed: `true`, `false`, or its options. */
export function isEncryptedOption(value: unknown): boolean {
  if (typeof value === "boolean") return true;
  if (typeof value !== "object" || value === null || Array.isArray(value)) return false;
  return Object.entries(value).every(
    ([key, each]) =>
      Object.hasOwn(optionRules, key) &&
      (each === undefined || optionRules[key as keyof EncryptedOptions](each)),
  );
}

/** The contexts an attribute declared `encrypted` has, the one that encrypts first; null is none. */
export function encryptionContextsOf(
  encrypted: true | EncryptedOptions,
): readonly (string | null)[] {
  const context = encrypted === true ? undefined : encrypted.context;
  if (context === undefined) return [null];
  return typeof context === "string" ? [context] : context;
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
  readonly #contexts: readonly (string | null)[];
  /** Whether the column may still hold plain text. */
  readonly allowsUnencrypted: boolean;

  constructor(model: EncryptingModel, name: string, encrypted: true | EncryptedOptions) {
    this.#model = model;
    this.#name = name;
    this.#mode = encryptionModeOf(encrypted)!;
    this.#contexts = encryptionContextsOf(encrypted);
    this.allowsUnencrypted = encrypted !== true && encrypted.allowUnencrypted === true;
  }

  /** Every key a cell may be under: each encryption key in each context, the pair that encrypts first. */
  #keys(): readonly CipherKey[] {
    return encryptionKeysOf(this.#model).flatMap((secret) =>
      this.#contexts.map((context) => ({ secret, context })),
    );
  }

  /** `stored`, the attribute's stored form, as its column holds it; NULL stays NULL. */
  encrypt(stored: unknown): unknown {
    if (stored === null) return null;
    return encryptText(stored as string, this.#keys()[0]!, this.#mode);
  }

  /**
   * The cells a row holding `stored` may have: its ciphertext under each key and context, so a
   * condition finds the rows written before and after either changed, and itself when the column may hold plain text.
   * Never itself when it starts as ciphertext does: it would match another value's cell, so
   * whoever read one could use it as the value.
   */
  cellsHolding(stored: unknown): readonly unknown[] {
    const text = stored as string;
    const encrypted = this.#keys().map((key) => encryptText(text, key, this.#mode));
    return this.allowsUnencrypted && !isLikeCiphertext(text) ? [...encrypted, text] : encrypted;
  }

  /** A cell's text, the attribute's stored form; NULL stays NULL, and `DecryptionFailed` for any other cell no key decrypts. */
  decrypt(cell: unknown): unknown {
    if (cell === null || cell === undefined) return cell;
    if (typeof cell !== "string" || !isLikeCiphertext(cell)) return this.#unencrypted(cell);
    const text = decryptText(cell, this.#keys());
    if (text !== undefined) return text;
    throw new DecryptionFailed(
      modeOf(cell) === undefined
        ? `${this.#model.name}: "${this.#name}" starts as ciphertext does, in a form this version of Arbor can't read; did a later version write it?`
        : `${this.#model.name}: no encryption key decrypts "${this.#name}"; was the key that encrypted it removed from encryptionKey, or its context changed?`,
    );
  }

  /** `cell` encrypted under the first key and context, or itself when it is already, in the attribute's mode. */
  renewed(cell: unknown): unknown {
    const text = this.decrypt(cell);
    if (text === null || text === undefined) return cell;
    const first = this.#keys()[0]!;
    const isRandom = this.#mode === "random" && modeOf(cell as string) === "random";
    if (isRandom && decryptText(cell as string, [first]) !== undefined) return cell;
    return encryptText(text as string, first, this.#mode);
  }

  /** A cell that isn't ciphertext, as it is, or `DecryptionFailed` unless the column may hold one. */
  #unencrypted(cell: unknown): unknown {
    if (this.allowsUnencrypted) return cell;
    throw new DecryptionFailed(
      `${this.#model.name}: "${this.#name}" holds a value that isn't encrypted; encrypt the rows written before it was, with allowUnencrypted until they are`,
    );
  }
}
