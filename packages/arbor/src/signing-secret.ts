// The secrets a Model's tokens are signed with (#517): what its `signingSecret` returns from the
// Worker's env, or else process.env (`ARBOR_SIGNING_SECRET` unless it says otherwise), newest first,
// read when a token is made or checked; a missing one says how to set it there (#885).
import { checkedSecrets, howToSetIn } from "./checked-secrets.ts";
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

/**
 * The Worker's env, read once. Module-level, but not request state (ADR-0003): it's the
 * Worker's, the same for every request.
 */
let workerEnv: Promise<WorkersEnv | undefined> | undefined;

/** An env secrets are read from, and whose it is: the Worker's, or the process's. */
interface SecretsSource {
  readonly env: SigningEnv;
  readonly readFrom: "worker" | "process";
}

/** The Worker's env, or else the process's (Node.js, Bun, tests, scripts). */
async function sourceOfSecrets(): Promise<SecretsSource> {
  workerEnv ??= workersEnv(() => import("cloudflare:workers"));
  const fromWorker = await workerEnv;
  if (fromWorker) return { env: fromWorker as SigningEnv, readFrom: "worker" };
  return { env: (processEnv() ?? {}) as SigningEnv, readFrom: "process" };
}

/** A signer for `model`'s `feature` tokens; `InvalidModel` when its secrets are unset or short. */
export async function signerOf(model: SigningModel, feature: SigningFeature): Promise<Signer> {
  return signerFor(secretsOf(model, await sourceOfSecrets()), feature);
}

function secretsOf(model: SigningModel, source: SecretsSource): string[] {
  return checkedSecrets(model.signingSecret(source.env), {
    owner: model.name,
    kind: "signing secret",
    howToSet: `${howToSet(source)}, or override signingSecret`,
  });
}

/** How to set the secret, for an app that set only its name before 0.20 too (#1007). */
function howToSet({ env, readFrom }: SecretsSource): string {
  const set = howToSetIn(readFrom, "ARBOR_SIGNING_SECRET");
  if (env.SECRET_KEY_BASE === undefined || env.ARBOR_SIGNING_SECRET !== undefined) return set;
  return `SECRET_KEY_BASE is no longer read, so ${set}, to the same value so tokens already sent still work`;
}
