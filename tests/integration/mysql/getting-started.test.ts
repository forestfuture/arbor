// Getting started on MySQL: its files are what the tutorial's commands write in a Worker and on Node, and its app runs on Node through src/server.ts.
import { afterAll, beforeAll, describe, test } from "vite-plus/test";
import {
  expectTheCommandsOutput,
  expectTheTutorialsRequests,
  migratedApp,
  serveOnNode,
} from "../../support/getting-started.ts";
import { openMysqlDatabase, type MysqlDatabase } from "../../support/mysql.ts";
import { scratchDirs } from "../../support/scratch.ts";

const scratch = scratchDirs();
// Starting the server takes vpx a few seconds, more in CI.
const serveTimeout = 60_000;

describe("Getting started on MySQL", () => {
  let database: MysqlDatabase;
  beforeAll(async () => {
    database = await openMysqlDatabase([]);
  });
  afterAll(() => database.dispose());

  test.each(["worker", "node"] as const)(
    "its arbor.jsonc and migrations are what init and g model write (%s)",
    async (runtime) => {
      await expectTheCommandsOutput(scratch("getting-started-"), "mysql", runtime);
    },
  );

  test(
    "its app answers the tutorial's requests on Node",
    async () => {
      const cwd = await migratedApp(scratch("getting-started-"), "mysql", { url: database.url });
      await expectTheTutorialsRequests(await serveOnNode(cwd, database.url));
    },
    serveTimeout,
  );
});
