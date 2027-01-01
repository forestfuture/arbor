// An encrypted attribute in a Worker without Node.js compatibility (#651): the cipher is Node's, so encrypting says which setting turns it on, and a Model that encrypts nothing never needs it.
import { writeFileSync } from "node:fs";
import { join } from "node:path";
import { expect, test } from "vite-plus/test";
import { startMiniflare } from "../../support/miniflare.ts";
import { scratchDirs } from "../../support/scratch.ts";
import { runWrangler } from "../../support/wrangler.ts";

const scratch = scratchDirs();
const source = new URL("../../../packages/arbor/src/", import.meta.url).pathname;

const worker = `
import { Model } from "${source}index.ts";
import { connect } from "${source}adapters/d1/index.ts";

class Note extends Model.define({ id: { type: "integer", null: false }, body: "string" }) {
  static table = "notes";
}
class SecretNote extends Model.define({
  id: { type: "integer", null: false },
  body: { type: "string", encrypted: true },
}) {
  static table = "notes";
  static encryptionKey() { return "an-encryption-key-of-at-least-32-bytes"; }
}

export default {
  async fetch(_request, env) {
    await env.DB.exec("CREATE TABLE IF NOT EXISTS notes (id INTEGER PRIMARY KEY, body TEXT)");
    const db = connect(env.DB);
    const note = await db.model(Note).create({ body: "Hello" });
    const refused = await db.model(SecretNote).create({ body: "Hello" }).catch((error) => error);
    return Response.json({ body: note.body, refused: refused.name + ": " + refused.message });
  },
};
`;

test("an encrypted attribute needs Node.js compatibility, and says how to turn it on", async () => {
  const cwd = scratch("encryption-");
  writeFileSync(join(cwd, "index.ts"), worker);
  const config = { name: "encryption", main: "index.ts", compatibility_date: "2026-01-01" };
  writeFileSync(join(cwd, "wrangler.jsonc"), JSON.stringify(config));
  runWrangler(cwd, ["deploy", "--dry-run", "--outdir", join(cwd, ".bundle")]);
  const mf = startMiniflare({ main: join(cwd, ".bundle", "index.js"), d1: { DB: "DB" } });

  try {
    const answer = (await (await mf.dispatchFetch("http://localhost/")).json()) as object;

    expect(answer).toMatchObject({
      body: "Hello",
      refused: expect.stringMatching(
        /^ArborError: Encrypted attributes need Node\.js compatibility: .*nodejs_compat/,
      ) as unknown,
    });
  } finally {
    await mf.dispose();
  }
}, 60_000);
