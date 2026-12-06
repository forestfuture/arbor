// Better Auth's own adapter suite for the core operations, through /better-auth with no Models mapped.
import { normalTestSuite } from "@better-auth/test-utils/adapter";
import { runAdapterSuite } from "./adapter-suite.ts";

await runAdapterSuite(normalTestSuite);
