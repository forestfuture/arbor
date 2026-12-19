// Getting started on Postgres: its files are what the tutorial's commands write in a Worker and on Node, and its app runs on Node through src/server.ts. Moving to Postgres runs the same app in a Worker, through Hyperdrive.
import { afterAll, beforeAll, describe, test } from "vite-plus/test";
import {
  expectTheCommandsOutput,
  expectTheTutorialsRequests,
  migratedApp,
  serveOnNode,
} from "../../support/getting-started.ts";
import { openPgSchema, type PgSchema } from "../../support/pg.ts";
import { scratchDirs } from "../../support/scratch.ts";

const scratch = scratchDirs();
// Starting the server takes vpx a few seconds, more in CI.
const serveTimeout = 60_000;

describe("Getting started on Postgres", () => {
  // A schema of its own: the app on Node reaches it through the URL's search_path.
  let database: PgSchema;
  beforeAll(async () => {
    database = await openPgSchema([]);
  });
  afterAll(() => database.dispose());

  test.each(["worker", "node"] as const)(
    "its arbor.jsonc and migrations are what init and g model write (%s)",
    async (runtime) => {
      await expectTheCommandsOutput(scratch("getting-started-"), "postgres", runtime);
    },
  );

  test(
    "its app answers the tutorial's requests on Node",
    async () => {
      const cwd = await migratedApp(scratch("getting-started-"), "postgres", { url: database.url });
      await expectTheTutorialsRequests(await serveOnNode(cwd, database.url));
    },
    serveTimeout,
  );
});
