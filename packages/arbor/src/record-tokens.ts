// The record methods that make a signed token (#517), and the app's secrets: `signedId()`,
// `generateTokenFor()` and the statics `generatesTokenFor`, `signingSecret` and `encryptionKey`
// (#651), between Model and its statics, so model.ts stays the record class's own.
import { ModelStatics } from "./model-statics.ts";
import type { AbstractModelClass, Model } from "./model.ts";
import { signedIdOf, type SignedIdOptions } from "./signed-ids.ts";
import type { EncryptionEnv, EncryptionKeys } from "./encryption-keys.ts";
import type { SigningEnv, SigningSecrets } from "./signing-secret.ts";
import { declareTokenFor, tokenFor, type TokenForOptions } from "./tokens-for.ts";

/**
 * The token methods Model's records have, and the secret their tokens are signed with.
 * @unnamed
 */
export abstract class RecordTokens extends ModelStatics {
  /**
   * The secret this Model's tokens are signed with, from the Worker's env (or `process.env`
   * outside a Worker): `ARBOR_SIGNING_SECRET` unless overridden, on the app's base class. A list
   * rotates secrets: the first signs, and every one verifies. Each is at least 32 bytes.
   */
  static signingSecret(env: SigningEnv): SigningSecrets {
    return env.ARBOR_SIGNING_SECRET;
  }

  /**
   * The key this Model's encrypted attributes are encrypted with (#651), from the Worker's env (or
   * `process.env` outside a Worker): `ARBOR_ENCRYPTION_KEY` unless overridden, on the app's base
   * class. A list rotates keys: the first encrypts, and every one decrypts. Each is at least 32
   * bytes. Losing it loses what it encrypted.
   */
  static encryptionKey(env: EncryptionEnv): EncryptionKeys {
    return env.ARBOR_ENCRYPTION_KEY;
  }

  /**
   * Declares tokens for a purpose, in `static {}`: `this.generatesTokenFor("emailConfirmation", {
   * expiresIn: { days: 1 }, dependsOn: (user) => user.email })`. A record makes one with
   * `generateTokenFor(purpose)`, and `findByTokenFor(purpose, token)` finds it again until it
   * expires or the value it depends on changes. Declaring a purpose again replaces it.
   */
  static generatesTokenFor<C extends AbstractModelClass>(
    this: C,
    purpose: string,
    options?: TokenForOptions<InstanceType<C>>,
  ): void {
    declareTokenFor(this, purpose, options as TokenForOptions<Model>);
  }

  /**
   * A token for `purpose`, which its Model declares with `generatesTokenFor`, for
   * `findByTokenFor` to find this saved record by. `RecordNotSaved` for a new record.
   */
  async generateTokenFor(purpose: string): Promise<string> {
    return tokenFor(this as unknown as Model, purpose);
  }

  /**
   * This saved record's primary key, signed with its Model's secret, for `findSigned` to find it
   * by: for a purpose, if given, and until it expires, if given. `RecordNotSaved` for a new record.
   */
  async signedId(options?: SignedIdOptions): Promise<string> {
    return signedIdOf(this as unknown as Model, options);
  }
}
