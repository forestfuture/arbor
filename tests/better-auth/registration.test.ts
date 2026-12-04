// Guard: Better Auth's adapter test suite registers its tests with the runner `vp test` starts, though it imports `vitest` itself.
import { memoryAdapter } from "better-auth/adapters/memory";
import { testAdapter, transactionsTestSuite } from "@better-auth/test-utils/adapter";

const db: Record<string, unknown[]> = { user: [], session: [], account: [], verification: [] };
const { execute } = await testAdapter({
  adapter: () => memoryAdapter(db),
  runMigrations: () => {},
  tests: [transactionsTestSuite()],
});
execute();
