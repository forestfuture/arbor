// Better Auth's own adapter suite for transactions, through /better-auth with no Models mapped.
import { transactionsTestSuite } from "@better-auth/test-utils/adapter";
import { runAdapterSuite } from "./adapter-suite.ts";

await runAdapterSuite(transactionsTestSuite);
