// A D1 contender whose find-by-key makes one more round trip than it says. It has no other operation.
import type { D1Contender } from "../../../../tools/benchmarks/harness/d1/contender.ts";
import { serve } from "../../../../tools/benchmarks/harness/d1/serve.ts";

export default serve((db) => {
  const operations = {
    "find-by-key": {
      queries: 2,
      roundTrips: 1,
      async run({ id }: { id: number }) {
        await db.prepare("SELECT 1").run();
        return db.prepare("SELECT * FROM authors WHERE id = ?").bind(id).first();
      },
    },
  };
  return { operations } as unknown as D1Contender;
});
