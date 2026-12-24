// A D1 contender with a different mistake in each operation it has, none in its result.
import type { D1Contender } from "../../../../tools/benchmarks/harness/d1/contender.ts";
import { serve } from "../../../../tools/benchmarks/harness/d1/serve.ts";

interface NewAuthor {
  name: string;
  email: string;
  createdAt: Date;
}

export default serve((db) => {
  const operations = {
    "find-by-key": {
      queries: 2,
      roundTrips: 1,
      /** Makes one more round trip than it says. */
      async run({ id }: { id: number }) {
        await db.prepare("SELECT 1").run();
        return db.prepare("SELECT * FROM authors WHERE id = ?").bind(id).first();
      },
    },
    "load-1000": {
      queries: 1,
      roundTrips: 1,
      /** Sends a query that isn't counted. */
      run: () => db.exec("SELECT 1"),
    },
    insert: {
      queries: 1,
      roundTrips: 1,
      /** Stores the date as a number. */
      async run({ name, email, createdAt }: NewAuthor) {
        const id = await db
          .prepare("INSERT INTO authors (name, email, created_at) VALUES (?, ?, ?) RETURNING id")
          .bind(name, email, createdAt.getTime())
          .first("id");
        return { id, name, email, createdAt };
      },
    },
  };
  return { operations } as unknown as D1Contender;
});
