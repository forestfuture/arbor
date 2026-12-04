// The tests of Better Auth's adapter suite that the adapter can't pass yet, on each database, each with its reason and the issue tracking it. The goal is an empty list.
import type { AdapterName } from "../support/harness.ts";

/** A disabled test: why it can't pass, and the issue that tracks it. */
export interface DisabledTest {
  reason: string;
  issue: string;
}

/** Disabled tests by their name in Better Auth's suite, on each database. */
export const disabledTests: Record<AdapterName, Readonly<Record<string, DisabledTest>>> = {
  d1: {},
  sqlite: {},
  "better-sqlite3": {},
  pg: {},
  mysql: {},
  mariadb: {},
};

/** The suite's `disableTests` option for one database. */
export function disableTestsFor(adapter: AdapterName): Record<string, boolean> {
  return Object.fromEntries(Object.keys(disabledTests[adapter]).map((name) => [name, true]));
}
