// Raw `pg`, but its process is killed as it finds a record, as when memory runs out, for compare.test.ts.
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
        run: async () => process.kill(process.pid, "SIGKILL"),
      },
    },
  };
};
