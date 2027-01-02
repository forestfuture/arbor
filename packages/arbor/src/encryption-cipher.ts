// Encrypting an attribute's text and decrypting it (#651): AES-256-GCM under keys HKDF-SHA256 derives from the app's encryption key, run synchronously by Node's crypto, and the form a cell holds.
import { decode, encode } from "./base64url.ts";
import { builtinModule, NODE_COMPATIBILITY } from "./builtin-module.ts";
import { ArborError } from "./errors.ts";

/** The part of Node's crypto this module calls, typed here, since Workers' types have no Node. */
interface NodeCrypto {
  createCipheriv(algorithm: "aes-256-gcm", key: Uint8Array, nonce: Uint8Array): Cipher;
  createDecipheriv(algorithm: "aes-256-gcm", key: Uint8Array, nonce: Uint8Array): Decipher;
  createHmac(hash: "sha256", key: Uint8Array): Hmac;
  hkdfSync(hash: "sha256", secret: string, salt: string, info: string, length: number): ArrayBuffer;
}
interface Cipher {
  update(data: Uint8Array): Uint8Array;
  final(): Uint8Array;
  getAuthTag(): Uint8Array;
}
interface Decipher {
  update(data: Uint8Array): Uint8Array;
  final(): Uint8Array;
  setAuthTag(tag: Uint8Array): void;
}
interface Hmac {
  update(data: Uint8Array): Hmac;
  digest(): Uint8Array;
}

/**
 * How a value is encrypted: `random` makes a different ciphertext each time, and `deterministic`
 * the same one for the same text, so a condition can match it.
 * @unnamed
 */
export type EncryptionMode = "random" | "deterministic";

/** What a cell starts with in each mode: the form's version, so a later one can be told apart. */
const prefixes: Record<EncryptionMode, string> = {
  random: "arbor1r.",
  deterministic: "arbor1d.",
};

/**
 * What any form's cells start with, a later version's included: `arbor`, its version, letters for
 * its kind, and a dot. Reserved from the first release, so this one never takes a later form's
 * cell for plain text, while a deploy rolls out or after it's rolled back.
 */
const anyForm = /^arbor\d+[a-z]*\./;

const NONCE_BYTES = 12;
const TAG_BYTES = 16;
const KEY_BYTES = 32;

/** What a value is encrypted under: one of the app's encryption keys, and its attribute's context (#1005), or null without one. */
export interface CipherKey {
  readonly secret: string;
  readonly context: string | null;
}

/** The keys one encryption key gives in a context: one for each mode, and one that makes deterministic nonces. */
interface DerivedKeys extends Record<EncryptionMode, Uint8Array> {
  readonly nonce: Uint8Array;
}

let loaded: NodeCrypto | undefined;

/** Node's crypto, loaded when a value is first encrypted or decrypted, so other apps never need it. */
function nodeCrypto(): NodeCrypto {
  loaded ??= builtinModule<NodeCrypto>("node:crypto");
  if (loaded === undefined) {
    throw new ArborError(`Encrypted attributes need Node.js compatibility: ${NODE_COMPATIBILITY}`);
  }
  return loaded;
}

/**
 * Each encryption key's derived keys, by context. Module-level, but not request state (ADR-0003):
 * derived only from the key and the Models' contexts, which every request shares.
 */
const derived = new Map<string, Map<string | null, DerivedKeys>>();

function keysFrom({ secret, context }: CipherKey): DerivedKeys {
  let inContext = derived.get(secret);
  if (inContext === undefined) derived.set(secret, (inContext = new Map()));
  let keys = inContext.get(context);
  if (keys === undefined) inContext.set(context, (keys = derivedKeys(secret, context)));
  return keys;
}

/**
 * The context is part of what names each key, and not GCM's associated data: a deterministic nonce
 * comes from the text alone, and one nonce for two contexts under one key would give away GCM's
 * authentication key.
 */
function derivedKeys(secret: string, context: string | null): DerivedKeys {
  const node = nodeCrypto();
  const inContext = context === null ? "" : ` in ${context}`;
  const derive = (use: string) => {
    const info = `encrypted attribute ${use}${inContext}`;
    return new Uint8Array(node.hkdfSync("sha256", secret, "@forestfuture/arbor", info, KEY_BYTES));
  };
  return {
    random: derive("random"),
    deterministic: derive("deterministic"),
    nonce: derive("nonce"),
  };
}

/** `text` encrypted under `key`, as a cell holds it. */
export function encryptText(text: string, key: CipherKey, mode: EncryptionMode): string {
  const node = nodeCrypto();
  const keys = keysFrom(key);
  const plain = new TextEncoder().encode(text);
  // A deterministic nonce comes from the text, under a key of its own, so two texts sharing one is as unlikely as for random ones.
  const nonce =
    mode === "random"
      ? crypto.getRandomValues(new Uint8Array(NONCE_BYTES))
      : node.createHmac("sha256", keys.nonce).update(plain).digest().subarray(0, NONCE_BYTES);
  const cipher = node.createCipheriv("aes-256-gcm", keys[mode], nonce);
  const parts = [nonce, cipher.update(plain), cipher.final(), cipher.getAuthTag()];
  return `${prefixes[mode]}${encode(joined(parts))}`;
}

/** `cell`'s text, under the first of `keys` that decrypts it, or undefined when none does. */
export function decryptText(cell: string, keys: readonly CipherKey[]): string | undefined {
  const mode = modeOf(cell);
  if (mode === undefined) return undefined;
  const written = cell.slice(prefixes[mode].length);
  const bytes = decode(written);
  if (bytes === undefined || bytes.length < NONCE_BYTES + TAG_BYTES) return undefined;
  // Bytes have several spellings in base64url, and a condition finds only the one it was written in.
  if (encode(bytes) !== written) return undefined;
  for (const key of keys) {
    const plain = decrypted(bytes, keysFrom(key)[mode]);
    if (plain !== undefined) return new TextDecoder("utf-8", { ignoreBOM: true }).decode(plain);
  }
  return undefined;
}

/** Whether `text` starts as ciphertext does, in this form or a later one. */
export function isLikeCiphertext(text: string): boolean {
  return anyForm.test(text);
}

/** How `cell` was encrypted, by what it starts with, or undefined when it isn't in this form. */
export function modeOf(cell: string): EncryptionMode | undefined {
  if (cell.startsWith(prefixes.random)) return "random";
  return cell.startsWith(prefixes.deterministic) ? "deterministic" : undefined;
}

/** The plain text's bytes, or undefined when `key` didn't encrypt them or they were changed. */
function decrypted(bytes: Uint8Array, key: Uint8Array): Uint8Array | undefined {
  const nonce = bytes.subarray(0, NONCE_BYTES);
  const decipher = nodeCrypto().createDecipheriv("aes-256-gcm", key, nonce);
  decipher.setAuthTag(bytes.subarray(-TAG_BYTES));
  const start = decipher.update(bytes.subarray(NONCE_BYTES, -TAG_BYTES));
  try {
    return joined([start, decipher.final()]);
  } catch {
    return undefined;
  }
}

function joined(parts: readonly Uint8Array[]): Uint8Array {
  const all = new Uint8Array(parts.reduce((length, part) => length + part.length, 0));
  let at = 0;
  for (const part of parts) {
    all.set(part, at);
    at += part.length;
  }
  return all;
}
