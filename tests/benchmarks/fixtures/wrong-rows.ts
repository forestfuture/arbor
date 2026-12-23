// Raw `pg`, but its insert writes a second row that its result doesn't show, for compare.test.ts.
import { open as openPg } from "../../../tools/benchmarks/contenders/pg/contender.ts";
import type { OpenContender } from "../../../tools/benchmarks/harness/contender.ts";

export const open: OpenContender = (url) => {
  const pg = openPg(url);
  const insert = pg.operations.insert;
  return {
    ...pg,
    operations: {
      ...pg.operations,
      insert: {
        ...insert,
        queries: insert.queries * 2,
        async run(input) {
          const row = await insert.run(input);
          await insert.run({ ...input, email: `second-${input.email}` });
          return row;
        },
      },
    },
  };
};
