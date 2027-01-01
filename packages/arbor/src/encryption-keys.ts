// The keys a Model's attributes are encrypted with (#651): what its `encryptionKey` returns from the Worker's env, or else process.env (`ARBOR_ENCRYPTION_KEY` unless it says otherwise), newest first.

/** What a Model's `encryptionKey` reads keys from: the Worker's env, by name. */
export type EncryptionEnv = Readonly<Record<string, string | undefined>>;

/** What `encryptionKey` returns: a key, or a list of them, newest first; unset ones skipped. */
export type EncryptionKeys = string | readonly (string | undefined)[] | undefined;

/** A Model, as its encrypted attributes find their keys. */
export interface EncryptingModel {
  readonly name: string;
  encryptionKey(env: EncryptionEnv): EncryptionKeys;
}

/** `model`'s encryption keys, newest first. */
export function encryptionKeysOf(model: EncryptingModel): readonly string[] {
  const given = model.encryptionKey({});
  return (Array.isArray(given) ? given : [given]) as string[];
}
