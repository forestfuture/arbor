import { existsSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, test } from "vite-plus/test";
import { watchSchema } from "../../../packages/arbor/cli/schema/command.ts";
import {
  generatedSchema,
  run,
  schemaProjects,
  watchPoll,
  wranglerJsonc,
} from "../../support/schema-project.ts";

const project = schemaProjects();

describe("arbor schema, with Models", () => {
  /** A project whose schema and base class were generated, with these Model files added. */
  async function withModels(models: Record<string, string>, migrations = usersMigration) {
    const cwd = project({ "wrangler.jsonc": wranglerJsonc, ...migrations });
    await run(cwd);
    for (const [path, source] of Object.entries(models)) {
      writeFileSync(join(cwd, "src/models", path), source);
    }
    return cwd;
  }

  const usersMigration = {
    "migrations/0001.sql":
      "CREATE TABLE users (id INTEGER PRIMARY KEY, email TEXT NOT NULL);" +
      "CREATE TABLE posts (id INTEGER PRIMARY KEY, title TEXT);",
  };
  const base = 'import { ApplicationRecord } from "./application-record";\n';

  test("a Model whose table the migrations don't make fails, and the last good file is kept", async () => {
    const cwd = await withModels({
      "account.ts": `${base}export class Account extends ApplicationRecord {}\n`,
    });
    const before = generatedSchema(cwd);

    const { code, output } = await run(cwd);

    expect(code).toBe(1);
    expect(output).toBe(
      "src/models/account.ts: Account's table, accounts, isn't in the generated schema\n" +
        "Kept src/db/schema.ts as it was",
    );
    expect(generatedSchema(cwd)).toBe(before);
  });

  test("a Model file that can't be loaded is reported by its file", async () => {
    const cwd = await withModels({ "user.ts": "export class User extends {}\n" });

    const { code, output } = await run(cwd);

    expect(code).toBe(1);
    expect(output).toMatch(
      /^Couldn't load src\/models\/user\.ts: .+\nKept src\/db\/schema\.ts as it was$/s,
    );
  });

  test("an override of an attribute the table doesn't have is reported by its file", async () => {
    const cwd = await withModels({
      "user.ts": `${base}export class User extends ApplicationRecord {
  static override attributes = { emial: "string" } as const;
}
`,
    });

    const { code, output } = await run(cwd);

    expect([code, output]).toEqual([
      1,
      "src/models/user.ts: User has no attribute emial to override\nKept src/db/schema.ts as it was",
    ]);
  });

  test("a virtual attribute is accepted, and the schema types it through the Model (#356)", async () => {
    const cwd = await withModels({
      "user.ts": `${base}export class User extends ApplicationRecord {
  static override attributes = { termsOfService: { type: "boolean", virtual: true } } as const;
}
`,
    });

    const { code } = await run(cwd);

    expect(code).toBe(0);
    expect(generatedSchema(cwd)).toContain(
      'interface User extends TableAttributes<typeof users, (typeof User)["attributes"]> {}',
    );
    expect(generatedSchema(cwd)).not.toContain("termsOfService");
  });

  test("a virtual attribute named like a column is reported by its file (#356)", async () => {
    const cwd = await withModels({
      "user.ts": `${base}export class User extends ApplicationRecord {
  static override attributes = { email: { type: "string", virtual: true } } as const;
}
`,
    });

    const { code, output } = await run(cwd);

    expect([code, output]).toEqual([
      1,
      "src/models/user.ts: User.email is virtual, but User's table has a column for it; " +
        "rename it, or drop virtual\nKept src/db/schema.ts as it was",
    ]);
  });

  test("a secure password without a digest column is reported by its file (#355)", async () => {
    const cwd = await withModels({
      "user.ts": `${base}export class User extends ApplicationRecord {
  static override attributes = { password: { securePassword: true } } as const;
}
`,
    });

    const { code, output } = await run(cwd);

    expect([code, output]).toEqual([
      1,
      "src/models/user.ts: User.password is a secure password, so it needs a string attribute " +
        "passwordDigest with a column to keep its digest in\nKept src/db/schema.ts as it was",
    ]);
  });

  test("a secure token is accepted, and the schema types it through the Model (#355)", async () => {
    const cwd = await withModels({
      "user.ts": `${base}export class User extends ApplicationRecord {
  static override attributes = { email: { secureToken: true } } as const;
}
`,
    });

    const { code, output } = await run(cwd);

    expect([code, output]).toEqual([0, "Wrote src/db/schema.ts (2 tables) from migrations/"]);
    expect(generatedSchema(cwd)).not.toContain("secureToken");
  });

  test("an attribute alias is accepted, and left out of the schema (#509)", async () => {
    const cwd = await withModels({
      "user.ts": `${base}export class User extends ApplicationRecord {
  static override attributes = { login: { aliasOf: "email" } } as const;
}
`,
    });

    const { code } = await run(cwd);

    expect(code).toBe(0);
    expect(generatedSchema(cwd)).not.toContain("login");
  });

  test("an alias of a name that isn't an attribute is reported by its file (#509)", async () => {
    const cwd = await withModels({
      "user.ts": `${base}export class User extends ApplicationRecord {
  static override attributes = { login: { aliasOf: "mail" } } as const;
}
`,
    });

    const { code, output } = await run(cwd);

    expect([code, output]).toEqual([
      1,
      "src/models/user.ts: User.login is an alias of mail, which isn't an attribute\n" +
        "Kept src/db/schema.ts as it was",
    ]);
  });

  test("a Model exported as the default is refused, asking for a named export", async () => {
    const cwd = await withModels({
      "user.ts": `${base}export default class User extends ApplicationRecord {}\n`,
    });

    const { code, output } = await run(cwd);

    expect(code).toBe(1);
    expect(output).toBe(
      "src/models/user.ts exports User as its default; export it by name (export class User …), " +
        "so arbor schema can add its attributes\nKept src/db/schema.ts as it was",
    );
  });

  test("a missing schema file is written again, with the Models that import it", async () => {
    const cwd = await withModels({
      "user.ts": `${base}export class User extends ApplicationRecord {}\n`,
    });
    rmSync(join(cwd, "src/db/schema.ts"));

    const { code } = await run(cwd);

    expect(code).toBe(0);
    expect(generatedSchema(cwd)).toContain('  models: { User: "users" },');
  });

  test("a Model whose name isn't an identifier is refused, since its name is written as code", async () => {
    const cwd = await withModels({
      "user.ts": `${base}export class User extends ApplicationRecord {
  static override table = "users";
  static { Object.defineProperty(this, "name", { value: "User Account" }); }
}
`,
    });

    const { code, output } = await run(cwd);

    expect(code).toBe(1);
    expect(output).toBe(
      'src/models/user.ts exports a Model named "User Account", which isn\'t a name ' +
        "arbor schema can write as code; name the class with letters, digits, _ and $\n" +
        "Kept src/db/schema.ts as it was",
    );
  });

  test("--check with no schema file writes nothing, and says it's out of date", async () => {
    const cwd = await withModels({
      "user.ts": `${base}export class User extends ApplicationRecord {}\n`,
    });
    rmSync(join(cwd, "src/db"), { recursive: true });

    const { code, output } = await run(cwd, { check: true });

    expect([code, output]).toEqual([1, "src/db/schema.ts is out of date: run `arbor schema`"]);
    expect(existsSync(join(cwd, "src/db"))).toBe(false);
  });

  test("--check fails when a Model was added since the schema was generated", async () => {
    const cwd = await withModels({});
    writeFileSync(
      join(cwd, "src/models/user.ts"),
      `${base}export class User extends ApplicationRecord {}\n`,
    );

    const { code, output } = await run(cwd, { check: true });

    expect([code, output]).toEqual([1, "src/db/schema.ts is out of date: run `arbor schema`"]);
  });

  test("--watch regenerates when a Model file changes", async () => {
    const cwd = await withModels({});
    const stop = await watchSchema({ cwd }, () => {});

    await expect
      .poll(() => {
        writeFileSync(
          join(cwd, "src/models/user.ts"),
          `${base}export class User extends ApplicationRecord {}\n`,
        );
        return generatedSchema(cwd);
      }, watchPoll)
      .toContain('  models: { User: "users" },');
    stop();
  }, 60_000);
});
