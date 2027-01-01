// The keys a Model's attributes are encrypted with (#651): what its `encryptionKey` returns from the Worker's env, or else process.env (`ARBOR_ENCRYPTION_KEY` unless it says otherwise), the one that encrypts first.
import { builtinModule } from "./builtin-module.ts";
import { checkedSecrets, howToSetIn } from "./checked-secrets.ts";
import { processEnv } from "./workers-env.ts";

/** What a Model's `encryptionKey` reads keys from: the Worker's env, by name. */
export type EncryptionEnv = Readonly<Record<string, string | undefined>>;

/** What `encryptionKey` returns: a key, or a list of them, where the first encrypts and each decrypts; unset ones skipped. */
export type EncryptionKeys = string | readonly (string | undefined)[] | undefined;

/** A Model, as its encrypted attributes find their keys. */
export interface EncryptingModel {
  readonly name: string;
  encryptionKey(env: EncryptionEnv): EncryptionKeys;
}

/**
 * The Worker's env, read once, when it's there. Module-level, but not request state (ADR-0003):
 * it's the Worker's, the same for every request.
 */
let workerEnv: EncryptionEnv | undefined;

/**
 * The Worker's env, or undefined outside one. Read synchronously, where `workersEnv` awaits its
 * import, since a value is encrypted and decrypted as a query is built and a row is read.
 */
function workerEnvNow(): EncryptionEnv | undefined {
  workerEnv ??= builtinModule<{ env: EncryptionEnv }>("cloudflare:workers")?.env;
  return workerEnv;
}

/** `model`'s encryption keys, the one that encrypts first; `InvalidModel` when they're unset or too short. */
export function encryptionKeysOf(model: EncryptingModel): readonly string[] {
  const fromWorker = workerEnvNow();
  const env = fromWorker ?? ((processEnv() ?? {}) as EncryptionEnv);
  const given = model.encryptionKey(env);
  const readFrom = fromWorker === undefined ? "process" : "worker";
  return checkedSecrets(given, {
    owner: model.name,
    kind: "encryption key",
    howToSet: `${howToSetIn(readFrom, "ARBOR_ENCRYPTION_KEY")}, or override encryptionKey`,
  });
}
