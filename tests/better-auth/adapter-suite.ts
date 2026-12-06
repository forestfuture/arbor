// Runs one of Better Auth's own adapter test suites through /better-auth with no Models mapped, so a Model built at runtime serves each table, on a database of its own: one suite per test file, so the suites run in parallel (#806).
import { afterAll } from "vite-plus/test";
import { normalTestSuite, testAdapter } from "@better-auth/test-utils/adapter";
import { arborAdapter } from "@forestfuture/arbor/better-auth";
import { openBetterAuthDatabase } from "../support/better-auth.ts";
import { disableTestsFor } from "./disabled-tests.ts";

/** One of Better Auth's adapter suites, as `@better-auth/test-utils/adapter` exports each. */
type AdapterSuite = typeof normalTestSuite;

/** Opens a database, and runs `suite` on it through /better-auth. */
export async function runAdapterSuite(suite: AdapterSuite): Promise<void> {
  const database = await openBetterAuthDatabase();
  afterAll(() => database.harness.dispose());
  const { db } = database;
  const { execute } = await testAdapter({
    adapter: () => arborAdapter({ models: {}, database: db }),
    runMigrations: (options) => database.runMigrations(options),
    tests: [suite({ disableTests: disableTestsFor(database.adapter) })],
  });
  execute();
}
