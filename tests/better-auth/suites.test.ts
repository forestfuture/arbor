// Better Auth's own adapter test suite, all seven suites, through /better-auth with no Models mapped, so a Model built at runtime serves each table.
import { afterAll } from "vite-plus/test";
import {
  authFlowTestSuite,
  caseInsensitiveTestSuite,
  joinsTestSuite,
  normalTestSuite,
  numberIdTestSuite,
  testAdapter,
  transactionsTestSuite,
  uuidTestSuite,
} from "@better-auth/test-utils/adapter";
import { arborAdapter } from "../../packages/arbor/src/integrations/better-auth/index.ts";
import { openBetterAuthDatabase } from "../support/better-auth.ts";
import { disableTestsFor } from "./disabled-tests.ts";

const database = await openBetterAuthDatabase();
afterAll(() => database.harness.dispose());
const db = database.harness.connect();
const disableTests = disableTestsFor(database.adapter);

const { execute } = await testAdapter({
  adapter: () => arborAdapter({ models: {}, database: db }),
  runMigrations: (options) => database.runMigrations(options),
  tests: [
    normalTestSuite({ disableTests }),
    authFlowTestSuite({ disableTests }),
    caseInsensitiveTestSuite({ disableTests }),
    joinsTestSuite({ disableTests }),
    numberIdTestSuite({ disableTests }),
    transactionsTestSuite({ disableTests }),
    uuidTestSuite({ disableTests }),
  ],
});
execute();
