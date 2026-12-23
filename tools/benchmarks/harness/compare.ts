// A whole run: seeds a database, checks and times each contender on it, and writes the figures to a file.
import { startContender, type ContenderProcess } from "./contender-process.ts";
import { createDatabase, type DataSize } from "./database.ts";
import { writeRun, type Result } from "./run-file.ts";
import { percentile } from "./statistics.ts";

export interface CompareOptions {
  /** The Postgres server's connection string. The run makes a database of its own there. */
  server: string;
  data: DataSize;
  /** Where to write the figures. */
  file: string;
}

/** The clients in each contender's pool: `pg`'s own default. */
const poolSize = 10;

async function results(contender: ContenderProcess, data: DataSize): Promise<Result[]> {
  const { queries } = await contender.check("find-by-key", { id: 1 });
  const inputs = Array.from({ length: 100 }, (_, index) => ({ id: (index % data.authors) + 1 }));
  const { latenciesMs } = await contender.measure("find-by-key", inputs);
  return [
    {
      contender: contender.name,
      operation: "find-by-key",
      queries,
      p50Ms: percentile(latenciesMs, 50),
    },
  ];
}

export async function compare({ server, data, file }: CompareOptions): Promise<void> {
  const database = await createDatabase(server, data);
  try {
    const contender = await startContender("pg", database.url, poolSize);
    try {
      writeRun(file, { format: 1, results: await results(contender, data) });
    } finally {
      await contender.stop();
    }
  } finally {
    await database.dispose();
  }
}
