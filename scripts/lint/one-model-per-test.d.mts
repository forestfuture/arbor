// The one-model-per-test rule's type, and the type of its actions, for its tests to import.
import type { Rule } from "vite-plus/lint/plugins";

declare const oneModelPerTest: Rule;
export default oneModelPerTest;

/** The calls the rule takes for actions on a Model, for the test that checks it knows every write. */
export declare const actions: ReadonlySet<string>;
