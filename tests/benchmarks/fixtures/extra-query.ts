// Raw `pg`, but it finds the record twice, for compare.test.ts.
import { open as openPg } from "../../../tools/benchmarks/contenders/pg/contender.ts";
import type { OpenContender } from "../../../tools/benchmarks/harness/contender.ts";

export const open: OpenContender = (url) => {
  const pg = openPg(url);
  const find = pg.operations["find-by-key"];
  return {
    ...pg,
    operations: {
      ...pg.operations,
      "find-by-key": {
        ...find,
        async run(input) {
          await find.run(input);
          return find.run(input);
        },
      },
    },
  };
};
