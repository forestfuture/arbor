// Better Auth's own adapter suite for sign-up and sign-in flows, through /better-auth with no Models mapped.
import { authFlowTestSuite } from "@better-auth/test-utils/adapter";
import { runAdapterSuite } from "./adapter-suite.ts";

await runAdapterSuite(authFlowTestSuite);
