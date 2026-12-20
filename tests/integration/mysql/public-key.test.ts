// A first login over a connection without TLS, as a user with a password: mysql2 fetches the server's RSA public key that MySQL's `caching_sha2_password` needs only when the connection string opts in, and the adapter turns nothing on itself (#887).
import { afterAll, beforeAll, describe, expect, test } from "vite-plus/test";
import { Model } from "../../../packages/arbor/src/index.ts";
import { connect } from "../../../packages/arbor/src/adapters/mysql/index.ts";
import {
  integrationServer,
  openMysqlDatabase,
  userWithPassword,
  type MysqlDatabase,
  type MysqlUser,
} from "../../support/mysql.ts";

const fixture = new URL("../../fixtures/mysql/products.sql", import.meta.url);

class Product extends Model.define({
  id: { type: "integer", null: false },
  title: { type: "string", null: false },
}) {
  static override table = "products";
}

/** What `run` failed with: its error's name, code and message. */
async function failureOf(run: () => Promise<unknown>) {
  try {
    await run();
    return undefined;
  } catch (error) {
    const { name, code, message } = error as Error & { code?: unknown };
    return { name, code, message };
  }
}

describe("a first login as a user with a password, on Node without TLS", () => {
  let database: MysqlDatabase;
  // A user each, so neither test logs in as one whose password the server has cached.
  let optedIn: MysqlUser;
  let notOptedIn: MysqlUser;

  beforeAll(async () => {
    database = await openMysqlDatabase([fixture]);
    optedIn = await userWithPassword(database);
    notOptedIn = await userWithPassword(database);
  });
  afterAll(async () => {
    await optedIn?.drop();
    await notOptedIn?.drop();
    await database?.dispose();
  });

  test("connects when the connection string has ?allowPublicKeyRetrieval=true", async () => {
    const url = new URL(optedIn.url);
    url.searchParams.set("allowPublicKeyRetrieval", "true");
    const db = connect(url.href);
    expect(await db.model(Product).count()).toBe(0);
  });

  // MariaDB's users log in with mysql_native_password, which needs no public key.
  test.skipIf(integrationServer() === "MARIADB_URL")(
    "fails with mysql2's own error when the connection string doesn't opt in",
    async () => {
      const db = connect(notOptedIn.url);
      expect(await failureOf(() => db.model(Product).count())).toEqual({
        name: "Error",
        code: "PUBLIC_KEY_RETRIEVAL_NOT_ALLOWED",
        message: expect.stringMatching(
          /^Server requested authentication using caching_sha2_password, which needs the server's RSA public key\./,
        ),
      });
    },
  );
});
