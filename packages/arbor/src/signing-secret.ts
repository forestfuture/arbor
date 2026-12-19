// The secrets a Model's tokens are signed with (#517): what its `signingSecret` returns from the
// Worker's env, or else process.env (`SECRET_KEY_BASE` unless it says otherwise), newest first,
// read when a token is made or checked; a missing one says how to set it there (#885).
import { InvalidModel } from "./errors.ts";
import { signerFor, type Signer, type SigningFeature } from "./message-signing.ts";
import { processEnv, workersEnv, type WorkersEnv } from "./workers-env.ts";

/** What a Model's `signingSecret` reads secrets from: the Worker's env, by name. */
export type SigningEnv = Readonly<Record<string, string | undefined>>;

/** What `signingSecret` returns: a secret, or a list of them, newest first; unset ones skipped. */
export type SigningSecrets = string | readonly (string | undefined)[] | undefined;

/** A Model, as its tokens find their secrets. */
export interface SigningModel {
  readonly name: string;
  signingSecret(env: SigningEnv): SigningSecrets;
}

/** The fewest bytes a secret has: HMAC-SHA256's own key length. */
const MINIMUM_BYTES = 32;

/**
 * The Worker's env, read once. Module-level, but not request state (ADR-0003): it's the
 * Worker's, the same for every request.
 */
let workerEnv: Promise<WorkersEnv | undefined> | undefined;

/** Where secrets are read from: the Worker's env, or else the process's (Node.js, Bun, tests). */
interface SecretsSource {
  readonly env: SigningEnv;
  readonly inWorker: boolean;
}

async function sourceOfSecrets(): Promise<SecretsSource> {
  workerEnv ??= workersEnv(() => import("cloudflare:workers"));
  const fromWorker = await workerEnv;
  if (fromWorker) return { env: fromWorker as SigningEnv, inWorker: true };
  return { env: (processEnv() ?? {}) as SigningEnv, inWorker: false };
}

/** How to set the default secret, where the secrets are read from. */
function howToSetSecret(inWorker: boolean): string {
  return inWorker
    ? "set SECRET_KEY_BASE as a secret (wrangler secret put SECRET_KEY_BASE)"
    : "set the SECRET_KEY_BASE environment variable";
}

/** A signer for `model`'s `feature` tokens; `InvalidModel` when its secrets are unset or short. */
export async function signerOf(model: SigningModel, feature: SigningFeature): Promise<Signer> {
  return signerFor(secretsOf(model, await sourceOfSecrets()), feature);
}

function secretsOf(model: SigningModel, { env, inWorker }: SecretsSource): string[] {
  const given = model.signingSecret(env);
  const listed: readonly unknown[] = Array.isArray(given) ? given : [given];
  const secrets = listed.filter((secret) => secret !== undefined && secret !== null);
  if (secrets.length === 0) {
    throw new InvalidModel(
      `${model.name} has no signing secret: ${howToSetSecret(inWorker)}, or override signingSecret`,
    );
  }
  for (const secret of secrets) {
    if (typeof secret !== "string" || new TextEncoder().encode(secret).length < MINIMUM_BYTES) {
      throw new InvalidModel(
        `${model.name}'s signing secret must be a string of at least ${MINIMUM_BYTES} bytes, ` +
          "such as openssl rand -hex 32 makes",
      );
    }
  }
  return secrets as string[];
}
