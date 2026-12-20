import { existsSync, readFileSync } from "node:fs";
import { createRequire } from "node:module";
import { describe, expect, test } from "vite-plus/test";
import { renderSchema, type SchemaSource } from "../../packages/arbor/cli/schema/render.ts";

// The ESLint and typescript-eslint tools/eslint pins, apart from the workspace, since
// typescript-eslint doesn't support the workspace's TypeScript (#920). Install them with
// `pnpm install --frozen-lockfile --ignore-scripts --dir tools/eslint`; CI does.
const tools = new URL("../../tools/eslint/", import.meta.url);
// On CI they run whether or not it is, so a missing install fails rather than skips them.
const installed = existsSync(new URL("node_modules/typescript-eslint", tools));
const skipped = !installed && process.env["CI"] === undefined;
if (skipped) console.log("Skipping the schema lint tests: tools/eslint isn't installed");

/** A message ESLint reports: its rule, and what it says. */
interface LintMessage {
  ruleId: string | null;
  message: string;
}

/** The part of ESLint's `Linter` these tests use. */
interface Linter {
  verify(code: string, config: unknown, filename: string): LintMessage[];
}

/** The part of typescript-eslint these tests use: its shared configs. */
interface TypescriptEslint {
  configs: Record<"recommended" | "strict", unknown[]>;
}

/** ESLint's `Linter` and typescript-eslint, loaded from tools/eslint once, when a test first lints. */
let linters: Promise<{ linter: Linter; tseslint: TypescriptEslint }> | undefined;

/** ESLint's `Linter` and typescript-eslint, imported from tools/eslint. */
async function importLinters(): Promise<{ linter: Linter; tseslint: TypescriptEslint }> {
  const require = createRequire(new URL("package.json", tools));
  const eslint = (await import(require.resolve("eslint"))) as {
    Linter: new (options: { configType: "flat" }) => Linter;
  };
  const tseslint = (await import(require.resolve("typescript-eslint"))) as {
    default: TypescriptEslint;
  };
  return { linter: new eslint.Linter({ configType: "flat" }), tseslint: tseslint.default };
}

const string = { type: "string", null: false } as const;

/** A schema with several Models: two sharing a module, one with enum scopes, one whose line wraps. */
const schema: SchemaSource = {
  adapter: { factory: "d1", from: "@forestfuture/arbor/d1" },
  binding: "DB",
  tables: [
    { name: "posts", exportName: "posts", primaryKey: "id", attributes: { id: string } },
    {
      name: "users",
      exportName: "users",
      primaryKey: "id",
      attributes: { id: string, role: { ...string, enum: ["member", "editor"] } },
    },
    {
      name: "subscription_renewal_reminders",
      exportName: "subscriptionRenewalReminders",
      primaryKey: "id",
      attributes: { id: string },
    },
  ],
  models: [
    { className: "Post", table: "posts", module: "../models/post" },
    { className: "DraftPost", table: "posts", module: "../models/post" },
    {
      className: "User",
      table: "users",
      module: "../models/user",
      enumScopes: ["member", "notMember", "editor", "notEditor"],
    },
    {
      className: "SubscriptionRenewalReminder",
      table: "subscription_renewal_reminders",
      module: "../models/subscription-renewal-reminder",
    },
  ],
};

/** The rules a file breaks under one of typescript-eslint's configs, as `rule: message`. */
async function problems(code: string, config: "recommended" | "strict"): Promise<string[]> {
  linters ??= importLinters();
  const { linter, tseslint } = await linters;
  const messages = linter.verify(code, tseslint.configs[config], "src/db/schema.ts");
  return messages.map(({ ruleId, message }) => `${ruleId ?? "eslint"}: ${message}`);
}

describe.skipIf(skipped)("a generated schema under typescript-eslint (#920)", () => {
  const generated = renderSchema(schema, "migrations/", "0003_create_reminders.sql");

  test.each(["recommended", "strict"] as const)("breaks no rule of %s", async (config) => {
    expect(await problems(generated, config)).toEqual([]);
  });

  test("breaks no rule of strict in the committed fixture project", async () => {
    const fixture = new URL("../fixtures/schema-project/schema.ts", import.meta.url);

    expect(await problems(readFileSync(fixture, "utf8"), "strict")).toEqual([]);
  });
});
