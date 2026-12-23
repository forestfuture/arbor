// The Postgres server the benchmarks' tests run on, and the small amount of data they seed.
import type { DataSize } from "../../tools/benchmarks/harness/data-size.ts";

/** The server's connection string: compose.yml's postgres-bench unless the variable names another. */
export const benchmarkServer =
  process.env["BENCHMARK_DATABASE_URL"] ?? "postgres://postgres:postgres@127.0.0.1:5433/postgres";

/** Enough rows for every operation to return what it does on a full run, and no more. */
export const smallData: DataSize = { authors: 120, postsPerAuthor: 10, commentsPerPost: 5 };
