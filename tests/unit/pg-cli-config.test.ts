import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, test } from "vite-plus/test";
import { projectDatabases } from "../../packages/arbor/cli/project/config-file.ts";
import { cli } from "../../packages/arbor/cli/adapters/postgresql/plugin.ts";
import { scratchDirs } from "../support/scratch.ts";

const scratch = scratchDirs();

/** The PostgreSQL adapter's databases in a project whose arbor.jsonc is `text`. */
function databasesIn(text: string) {
  const cwd = project({ "arbor.jsonc": text });
  const config = projectDatabases(cwd);
  if (typeof config === "string") throw new Error(config);
  return { cwd, result: cli.databases(config) };
}

/** A project with these files, by path. */
function project(files: Record<string, string>): string {
  const cwd = scratch("pg-config-", true);
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(join(cwd, path, ".."), { recursive: true });
    writeFileSync(join(cwd, path), text);
  }
  return cwd;
}

// Postgres's databases are declared in the project's own config file (#285).
describe("the PostgreSQL adapter's databases, from arbor.jsonc", () => {
  test("are its databases, by binding, with comments and trailing commas", () => {
    const { cwd, result } = databasesIn(`{
      // The app's databases.
      "databases": {
        "HYPERDRIVE": { "adapter": "postgresql", "url": "postgres://localhost/shop", },
        "LOGS": { "adapter": "postgresql", "migrationsDir": "db/logs", "remoteUrl": "\${LOGS_URL}" },
      },
    }`);

    expect(result).toEqual({
      ok: true,
      file: join(cwd, "arbor.jsonc"),
      dir: cwd,
      databases: [
        {
          binding: "HYPERDRIVE",
          migrationsDir: "migrations",
          migrationsTable: "schema_migrations",
          entry: { adapter: "postgresql", url: "postgres://localhost/shop" },
        },
        {
          binding: "LOGS",
          migrationsDir: "db/logs",
          migrationsTable: "schema_migrations",
          entry: { adapter: "postgresql", migrationsDir: "db/logs", remoteUrl: "${LOGS_URL}" },
        },
      ],
    });
  });

  test("says which setting isn't a string", () => {
    const errorOf = (entry: string) => {
      const { result } = databasesIn(`{ "databases": { "DB": ${entry} } }`);
      return result.ok ? "read" : result.error;
    };

    expect(errorOf('{ "migrationsDir": 1 }')).toBe(
      "arbor.jsonc: databases.DB.migrationsDir isn't a string",
    );
    expect(errorOf('{ "url": false }')).toBe("arbor.jsonc: databases.DB.url isn't a string");
  });

  // The schema is read from the database `url` names, migrated, so a schemaUrl is left over (#690).
  test("notes an entry that still sets schemaUrl, which nothing reads", () => {
    const { result } = databasesIn(
      '{ "databases": { "DB": { "url": "postgres://localhost/shop", "schemaUrl": "postgres://localhost/postgres" } } }',
    );

    expect(result).toMatchObject({
      ok: true,
      notes: [
        "arbor.jsonc: DB's schemaUrl isn't read any more, since the schema is read from its url once arbor migrate has migrated it; remove it",
      ],
    });
  });
});
