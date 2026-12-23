// The benchmark's database: created on the server for one run, seeded with the same rows every time, and dropped after it.
import { randomBytes } from "node:crypto";
import { readFileSync } from "node:fs";
import pg from "pg";
import type { DataSize } from "./data-size.ts";

export interface BenchmarkDatabase {
  url: string;
  /** Puts the seeded rows back: removes each author added since, and gives their keys again. */
  restore(): Promise<void>;
  /** The authors added since the seed, in key order. */
  addedAuthors(): Promise<Record<string, unknown>[]>;
  dispose(): Promise<void>;
}

const schema = readFileSync(
  new URL("../database/migrations/0001_create_tables.sql", import.meta.url),
  "utf8",
);
const seed = readFileSync(new URL("../database/seed.sql", import.meta.url), "utf8");

/** Runs `work` on a client of its own, connected to `url`. */
export async function withClient<T>(
  url: string,
  work: (client: InstanceType<typeof pg.Client>) => Promise<T>,
): Promise<T> {
  const client = new pg.Client({ connectionString: url });
  await client.connect();
  try {
    return await work(client);
  } finally {
    await client.end();
  }
}

/** The seed's SQL with each `:name` replaced by its number. */
function seedSql(size: DataSize): string {
  return seed.replaceAll(/:(authors|postsPerAuthor|commentsPerPost)\b/g, (_, name) =>
    String(size[name as keyof DataSize]),
  );
}

/** Creates a seeded database on `server`, under a name of its own. */
export async function createDatabase(server: string, size: DataSize): Promise<BenchmarkDatabase> {
  const name = `arbor_bench_${randomBytes(6).toString("hex")}`;
  const url = new URL(server);
  url.pathname = `/${name}`;
  const dispose = () =>
    withClient(server, async (client) => {
      await client.query({ text: `DROP DATABASE IF EXISTS ${name} WITH (FORCE)` });
    });
  await withClient(server, (client) => client.query({ text: `CREATE DATABASE ${name}` }));
  try {
    // Every later connection's time zone: Prisma 7's adapter reads a timestamptz's text as UTC,
    // whatever offset it ends with, so it's wrong in a session on another zone. Set for this user in
    // this database, which outranks a zone set for either one, and goes when the database does.
    await withClient(server, (client) =>
      client.query({
        text: `ALTER ROLE CURRENT_USER IN DATABASE ${name} SET timezone TO 'UTC'`,
      }),
    );
    await withClient(url.href, async (client) => {
      await client.query({ text: schema });
      await client.query({ text: seedSql(size) });
      // Its own statement: VACUUM can't run in the transaction several statements share.
      await client.query({ text: "VACUUM ANALYZE" });
    });
  } catch (error) {
    await dispose();
    throw error;
  }
  return {
    url: url.href,
    dispose,
    restore: () =>
      withClient(url.href, async (client) => {
        await client.query({ text: "DELETE FROM authors WHERE id > $1", values: [size.authors] });
        await client.query({
          text: "SELECT setval(pg_get_serial_sequence('authors', 'id'), $1)",
          values: [size.authors],
        });
        // Gives the deleted rows' space back, so no contender writes to a larger table than another.
        await client.query({ text: "VACUUM ANALYZE authors" });
      }),
    addedAuthors: () =>
      withClient(url.href, async (client) => {
        const { rows } = await client.query({
          text: "SELECT * FROM authors WHERE id > $1 ORDER BY id",
          values: [size.authors],
        });
        return rows;
      }),
  };
}
