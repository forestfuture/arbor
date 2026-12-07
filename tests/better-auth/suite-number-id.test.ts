// Better Auth's own adapter suite for numeric ids, through /better-auth with no Models mapped.
import { numberIdTestSuite } from "@better-auth/test-utils/adapter";
import { runAdapterSuite } from "./adapter-suite.ts";

await runAdapterSuite(numberIdTestSuite);
