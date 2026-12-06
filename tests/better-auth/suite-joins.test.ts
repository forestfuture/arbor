// Better Auth's own adapter suite for joins, through /better-auth with no Models mapped.
import { joinsTestSuite } from "@better-auth/test-utils/adapter";
import { runAdapterSuite } from "./adapter-suite.ts";

await runAdapterSuite(joinsTestSuite);
