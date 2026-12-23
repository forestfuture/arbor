// Raw `pg`, but finding a record fails with the NODE_ENV its process has, for compare.test.ts.
import { open as openPg } from "../../../tools/benchmarks/contenders/pg/contender.ts";
import type { OpenContender } from "../../../tools/benchmarks/harness/contender.ts";

export const open: OpenContender = (url) => {
  const pg = openPg(url);
  return {
    ...pg,
    operations: {
      ...pg.operations,
      "find-by-key": {
        queries: 1,
        run: () => Promise.reject(new Error(`NODE_ENV is ${process.env["NODE_ENV"]}`)),
      },
    },
  };
};
