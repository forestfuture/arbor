import { rmSync, symlinkSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, test } from "vite-plus/test";
import {
  generatedSchema,
  run,
  schemaProjects,
  wranglerJsonc,
  writeMigration,
} from "../../support/schema-project.ts";
import { scratchDirs } from "../../support/scratch.ts";

const project = schemaProjects();
const scratch = scratchDirs();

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

  test("with Models but no migrations folder, says so and keeps the schema", async () => {
    const cwd = await withModels({
      "user.ts": `${base}export class User extends ApplicationRecord {}\n`,
    });
    rmSync(join(cwd, "migrations"), { recursive: true });

    expect(await run(cwd)).toEqual({
      code: 1,
      output: "No migrations folder at migrations/\nKept src/db/schema.ts as it was",
    });
  });

  test("lists the Models it finds, and adds each one's attributes to its class", async () => {
    const cwd = await withModels({
      "user.ts": `${base}export class User extends ApplicationRecord {}\n`,
      "post.ts": `${base}export class Post extends ApplicationRecord {
  static { this.validates("title", { presence: true }); }
}
export class FeaturedPost extends Post {}
`,
    });

    const { code, output } = await run(cwd);

    const schema = generatedSchema(cwd);
    expect([code, output]).toEqual([0, "Wrote src/db/schema.ts (2 tables) from migrations/"]);
    expect(schema).toContain('  models: { Post: "posts", User: "users" },');
    expect(schema).toContain(
      'declare module "../models/user" {\n  interface User extends TableAttributes<typeof users',
    );
    expect(schema).not.toContain("FeaturedPost");
  });

  // A Model imports the schema by its real path, which differs from cwd's when a folder on the
  // way is a link (/tmp on macOS), so the stand-in schema is evaluated under its real path.
  test("lists its Models when schema.ts isn't there yet, run through a link to the project", async () => {
    const cwd = await withModels({
      "user.ts": `${base}export class User extends ApplicationRecord {}\n`,
    });
    rmSync(join(cwd, "src/db/schema.ts"));
    const linked = join(scratch("link-"), "app");
    symlinkSync(cwd, linked);

    const { code } = await run(linked);

    expect(code).toBe(0);
    expect(generatedSchema(cwd)).toContain('  models: { User: "users" },');
  });

  test("lists a Model by its modelName, and adds its attributes to its class", async () => {
    const cwd = await withModels({
      "writer.ts": `${base}export class Writer extends ApplicationRecord {
  static override modelName = "User";
}
`,
    });

    await run(cwd);

    const schema = generatedSchema(cwd);
    expect(schema).toContain('  models: { User: "users" },');
    expect(schema).toContain(
      'declare module "../models/writer" {\n  interface Writer extends TableAttributes<typeof users',
    );
  });

  test("a modelName that isn't a string fails, and the last good file is kept", async () => {
    const cwd = await withModels({
      "writer.ts": `${base}export class Writer extends ApplicationRecord {
  static override modelName = 1 as unknown as string;
}
`,
    });

    const { code, output } = await run(cwd);

    expect(code).toBe(1);
    expect(output).toBe(
      "src/models/writer.ts: Writer's modelName must be a string; remove it to use the class name\n" +
        "Kept src/db/schema.ts as it was",
    );
  });

  test("two Models with one modelName fail, and the last good file is kept", async () => {
    const cwd = await withModels({
      "user.ts": `${base}export class User extends ApplicationRecord {}\n`,
      "writer.ts": `${base}export class Writer extends ApplicationRecord {
  static override modelName = "User";
}
`,
    });

    const { code, output } = await run(cwd);

    expect(code).toBe(1);
    expect(output).toBe(
      "src/models/writer.ts: Writer and User (src/models/user.ts) both have the modelName User; " +
        "give each Model its own\n" +
        "Kept src/db/schema.ts as it was",
    );
  });

  test("--check reports the schema out of date once a Model's enum changes (#340)", async () => {
    const enumOf = (names: string) =>
      `${base}export class User extends ApplicationRecord {
  static override attributes = { email: { enum: [${names}] } } as const;
}
`;
    const cwd = await withModels({ "user.ts": enumOf('"sent"') });
    await run(cwd);
    const current = await run(cwd, { check: true });
    writeFileSync(join(cwd, "src/models/user.ts"), enumOf('"sent", "bounced"'));

    const stale = await run(cwd, { check: true });

    expect(current.code).toBe(0);
    expect(stale).toEqual({
      code: 1,
      output: "src/db/schema.ts is out of date: run `arbor schema`",
    });
  });

  test("a Model whose override is a custom type is found, and the schema is written (#20)", async () => {
    const cwd = await withModels({
      "user.ts": `import { defineType } from "@forestfuture/arbor";
${base}const address = defineType({
  storedAs: "string",
  cast: (input: unknown) => ({ address: String(input) }),
  serialize: (value) => value.address,
  deserialize: (stored) => ({ address: stored }),
});
export class User extends ApplicationRecord {
  static override attributes = { email: address } as const;
}
`,
    });

    const { code } = await run(cwd);

    expect(code).toBe(0);
    expect(generatedSchema(cwd)).toContain('models: { User: "users" }');
  });

  test("an enum whose method names clash fails, and the last good file is kept (#340)", async () => {
    const cwd = await withModels({
      "user.ts": `${base}export class User extends ApplicationRecord {
  static override attributes = { email: { enum: ["first", "second"] } } as const;
}
`,
      "step.ts": `${base}export class Step extends ApplicationRecord {
  static override table = "users";
  static override attributes = { email: { enum: ["then"] } } as const;
}
`,
      "writer.ts": `${base}export class Writer extends ApplicationRecord {
  static override table = "users";
  static override attributes = { email: { enum: ["sent"] } } as const;
  static override sent = this.scope((q) => q.where({ email: "sent" }));
}
`,
    });

    const { code, output } = await run(cwd);

    expect(code).toBe(1);
    expect(output).toBe(
      'src/models/step.ts: Step\'s enum email gives a scope named "then", which would make its ' +
        "Relations awaitable; give email a prefix or a suffix\n" +
        'src/models/user.ts: User\'s enum email gives a scope named "first", which is the name of a ' +
        "Relation method or a Model static; give email a prefix or a suffix\n" +
        'src/models/writer.ts: Writer declares "sent", which is also the name of a scope its enum ' +
        "email gives; rename it, or give email a prefix or a suffix\n" +
        "Kept src/db/schema.ts as it was",
    );
  });

  test("enum: true lists a generated enum's scopes from the first run that reads its CHECK (#64)", async () => {
    const cwd = await withModels({});
    writeMigration(
      cwd,
      "CREATE TABLE tasks (id INTEGER PRIMARY KEY, state TEXT CHECK (state IN ('open', 'done')));",
    );
    writeFileSync(
      join(cwd, "src/models/task.ts"),
      `${base}export class Task extends ApplicationRecord {
  static override attributes = { state: { enum: true } } as const;
}
`,
    );

    expect((await run(cwd)).code).toBe(0);

    const schema = generatedSchema(cwd);
    expect(schema).toContain(
      'state: { type: "string", enum: ["open", "done"], scopes: false, instanceMethods: false },',
    );
    expect(schema).toContain('enumScopes: { Task: ["open", "notOpen", "done", "notDone"] }');
  });

  test("--check reports the schema out of date once a migration changes a CHECK's list (#64)", async () => {
    const cwd = await withModels(
      {},
      {
        "migrations/0001.sql":
          "CREATE TABLE tasks (id INTEGER PRIMARY KEY, state TEXT CHECK (state IN ('open')));",
      },
    );
    const current = await run(cwd, { check: true });
    writeMigration(
      cwd,
      "DROP TABLE tasks; CREATE TABLE tasks (id INTEGER PRIMARY KEY, state TEXT CHECK (state IN ('open', 'done')));",
    );

    const stale = await run(cwd, { check: true });

    expect(current.code).toBe(0);
    expect(stale).toEqual({
      code: 1,
      output: "src/db/schema.ts is out of date: run `arbor schema`",
    });
  });

  test("a generated enum whose turned-on methods clash fails, saying how to fix it (#64)", async () => {
    const cwd = await withModels(
      {
        "task.ts": `${base}export class Task extends ApplicationRecord {
  static override attributes = { state: { enum: true } } as const;
}
`,
        "plain.ts": `${base}export class Plain extends ApplicationRecord {
  static override table = "tasks";
}
`,
      },
      {
        "migrations/0001.sql":
          "CREATE TABLE tasks (id INTEGER PRIMARY KEY, state TEXT CHECK (state IN ('new', 'done')));",
      },
    );

    const { code, output } = await run(cwd);

    expect(code).toBe(1);
    expect(output).toBe(
      'src/models/task.ts: Task\'s enum state gives a scope named "new", which is a reserved word; ' +
        "give state a prefix or a suffix, or leave its methods off (remove enum: true)\n" +
        "Kept src/db/schema.ts as it was",
    );
  });

  test("enum: true on a column the database doesn't restrict fails (#64)", async () => {
    const cwd = await withModels({
      "user.ts": `${base}export class User extends ApplicationRecord {
  static override attributes = { email: { enum: true } } as const;
}
`,
    });

    expect(await run(cwd)).toEqual({
      code: 1,
      output:
        'src/models/user.ts: User.email has no enum from the database to turn on; list its names instead (enum: ["…", …])\n' +
        "Kept src/db/schema.ts as it was",
    });
  });

  test("doesn't list classes Models are built on, or Models declaring their own attributes", async () => {
    const cwd = await withModels({
      "shared.ts": `${base}export abstract class Shared extends ApplicationRecord {
  static override abstract = true;
}
export class User extends Shared {}
export class Visit extends ApplicationRecord.define({ id: "integer" }) {}
`,
    });

    await run(cwd);

    expect(generatedSchema(cwd)).toContain('  models: { User: "users" },');
  });
});
