// Checking the secrets a Model's static gives, its signing secrets (#517) or its encryption keys (#651): at least one, each long enough, and never shown in an error.
import { InvalidModel } from "./errors.ts";

/** The fewest bytes a secret has: HMAC-SHA256's and AES-256's own key length. */
const MINIMUM_BYTES = 32;

/** Whose secrets are checked, and how an error says to set one. */
interface SecretsNamed {
  /** The Model's name. */
  readonly owner: string;
  /** `signing secret`, or `encryption key`. */
  readonly kind: string;
  readonly howToSet: string;
}

/** `given`, a secret or a list of them, as a list with unset ones left out; `InvalidModel` for none, or one too short. */
export function checkedSecrets(given: unknown, { owner, kind, howToSet }: SecretsNamed): string[] {
  const listed: readonly unknown[] = Array.isArray(given) ? given : [given];
  const secrets = listed.filter((secret) => secret !== undefined && secret !== null);
  if (secrets.length === 0) throw new InvalidModel(`${owner} has no ${kind}: ${howToSet}`);
  for (const secret of secrets) {
    if (typeof secret !== "string" || new TextEncoder().encode(secret).length < MINIMUM_BYTES) {
      throw new InvalidModel(
        `${owner}'s ${kind} must be a string of at least ${MINIMUM_BYTES} bytes, ` +
          "such as openssl rand -hex 32 makes",
      );
    }
  }
  return secrets as string[];
}

/** How to set the secret `name` where it's read from: the Worker's env, or the process's. */
export function howToSetIn(readFrom: "worker" | "process", name: string): string {
  return readFrom === "worker"
    ? `set ${name} as a secret (wrangler secret put ${name})`
    : `set the ${name} environment variable`;
}
