// Better Auth's own adapter suite for case-insensitive matching, through /better-auth with no Models mapped.
import { caseInsensitiveTestSuite } from "@better-auth/test-utils/adapter";
import { runAdapterSuite } from "./adapter-suite.ts";

await runAdapterSuite(caseInsensitiveTestSuite);
