// Better Auth's own adapter suite for UUID ids, through /better-auth with no Models mapped.
import { uuidTestSuite } from "@better-auth/test-utils/adapter";
import { runAdapterSuite } from "./adapter-suite.ts";

await runAdapterSuite(uuidTestSuite);
