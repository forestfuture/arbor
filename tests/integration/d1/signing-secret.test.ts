// A Model's signing secret inside a Worker (#517): read from the env cloudflare:workers gives,
// before any process.env.
import { afterAll, afterEach, beforeAll, describe, expect, test, vi } from "vite-plus/test";
import { Model } from "../../../packages/arbor/src/index.ts";
import { connect } from "../../../packages/arbor/src/adapters/d1/index.ts";
import { createTestDatabase, type TestDatabase } from "../../support/d1.ts";

// The Worker's env, as cloudflare:workers gives it; here it holds this test's secret.
const workers: { env: Record<string, unknown> } = { env: {} };
vi.mock("cloudflare:workers", () => workers);

const workerSecret = "the-worker-secret-of-at-least-32-bytes";

class Note extends Model.define({ id: { type: "integer", null: false }, body: "string" }) {
  static override table = "notes";
}

// The same table, its secret under a name of the app's own, which isn't set.
class CustomNote extends Note {
  static override signingSecret() {
    return undefined;
  }
}

// The same table, its secret given outright.
class SignedNote extends Model.define({ id: { type: "integer", null: false }, body: "string" }) {
  static override table = "notes";
  static override signingSecret() {
    return workerSecret;
  }
}

describe("a signing secret in a Worker", () => {
  let binding: TestDatabase;
  let dispose: () => Promise<void>;
  const db = () => connect(binding);

  beforeAll(async () => {
    ({ db: binding, dispose } = await createTestDatabase());
    await binding.exec("CREATE TABLE notes (id INTEGER PRIMARY KEY, body TEXT)");
  });
  afterAll(() => dispose());
  afterEach(() => {
    vi.unstubAllEnvs();
    delete workers.env.SECRET_KEY_BASE;
    delete workers.env.ARBOR_SIGNING_SECRET; // the env object stays: Arbor holds it once loaded
  });

  test("is ARBOR_SIGNING_SECRET from the Worker's env, not the process's", async () => {
    workers.env.ARBOR_SIGNING_SECRET = workerSecret;
    vi.stubEnv("ARBOR_SIGNING_SECRET", "the-process-secret-of-at-least-32-bytes");
    const note = await db().model(Note).create({ body: "Hello" });

    const signedId = await note.signedId();

    expect((await db().model(SignedNote).findSigned(signedId))?.id).toBe(note.id);
  });

  test("must be set, as one of the Worker's secrets", async () => {
    const note = await db().model(Note).create({ body: "Hello" });

    await expect(note.signedId()).rejects.toThrow(
      "set ARBOR_SIGNING_SECRET as a secret (wrangler secret put ARBOR_SIGNING_SECRET), or override signingSecret",
    );
  });

  test("says its old name isn't read only to an app that set no new one", async () => {
    workers.env.SECRET_KEY_BASE = workerSecret;
    const note = await db().model(CustomNote).create({ body: "Hello" });
    const renamed = "SECRET_KEY_BASE is no longer read, so set ARBOR_SIGNING_SECRET as a secret";

    await expect(note.signedId()).rejects.toThrow(renamed);

    workers.env.ARBOR_SIGNING_SECRET = workerSecret;
    await expect(note.signedId()).rejects.not.toThrow("SECRET_KEY_BASE");
  });
});
