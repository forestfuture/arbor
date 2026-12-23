// The Postgres server the benchmarks and their tests run on.

/** The server's connection string: compose.yml's postgres-bench unless the variable names another. */
export const benchmarkServer =
  process.env["BENCHMARK_DATABASE_URL"] ?? "postgres://postgres:postgres@127.0.0.1:5433/postgres";
