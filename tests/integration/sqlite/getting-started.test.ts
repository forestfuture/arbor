// Getting started on SQLite: its files are what the tutorial's commands write, and its app runs on Node through src/server.ts.
import { describe, test } from "vite-plus/test";
import {
  expectTheCommandsOutput,
  expectTheTutorialsRequests,
  migratedApp,
  serveOnNode,
} from "../../support/getting-started.ts";
import { scratchDirs } from "../../support/scratch.ts";

const scratch = scratchDirs();
// Starting the server takes vpx a few seconds, more in CI.
const serveTimeout = 60_000;
const file = "storage/development.sqlite3";

describe("Getting started on SQLite", () => {
  test("its arbor.jsonc and migrations are what init and g model write", async () => {
    await expectTheCommandsOutput(scratch("getting-started-"), "sqlite", "node");
  });

  test(
    "its app answers the tutorial's requests on Node",
    async () => {
      const cwd = await migratedApp(scratch("getting-started-"), "sqlite", { path: file });
      await expectTheTutorialsRequests(await serveOnNode(cwd, file));
    },
    serveTimeout,
  );
});
