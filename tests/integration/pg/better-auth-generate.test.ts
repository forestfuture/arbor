// `npx auth generate` on a Postgres project (#749): the /better-auth adapter's `createSchema` refusing a database it can't reach, as `arbor schema` does.
import { afterEach, describe, expect, test, vi } from "vite-plus/test";
import { arborAdapter } from "@forestfuture/arbor/better-auth";
import { pgSchemas, writePgProject } from "../../support/pg-project.ts";
import { scratchDirs } from "../../support/scratch.ts";

const scratch = scratchDirs();
const schemas = pgSchemas();
afterEach(() => vi.restoreAllMocks());

describe("createSchema on Postgres", () => {
  test("refuses a database it can't connect to, as arbor schema does", async () => {
    const { url } = await schemas();
    const missing = new URL(url);
    missing.pathname = "/arbor_no_such_database";
    const cwd = writePgProject(
      scratch("pg-better-auth-generate-", true),
      { HYPERDRIVE: { url: missing.href } },
      { "migrations/.gitkeep": "" },
    );
    vi.spyOn(process, "cwd").mockReturnValue(cwd);

    await expect(arborAdapter()({}).createSchema!({}, undefined)).rejects.toThrow(
      /^Couldn't connect to .*; start the server, or create the database/,
    );
  });
});
