import { join } from "node:path";
import { expect, test } from "vite-plus/test";
import { runSchema } from "../../../packages/arbor/cli/schema/command.ts";
import { migrateLocalD1 } from "../../support/local-d1.ts";
import { copyProject, scratchDirs } from "../../support/scratch.ts";

const snippets = new URL("../../../site/snippets/", import.meta.url).pathname;
const scratch = scratchDirs();

// Checks the agent skill's examples (site/snippets/skill/) against their migrations and Models.
// It runs the schema command, which compiles the library, so it runs here (#485).
test("the schema of the agent skill's examples is what their migrations and Models generate", async () => {
  const output: string[] = [];
  // Side by side, as in site/snippets/, since the skill's project runs Getting started's migrations.
  const folder = scratch("skill-");
  for (const project of ["skill", "getting-started"]) {
    copyProject(join(snippets, project), join(folder, project));
  }
  const cwd = join(folder, "skill");

  await migrateLocalD1(cwd);
  const options = { cwd, models: "models.ts", out: "schema.ts", check: true };

  expect(await runSchema(options, (line) => output.push(line))).toBe(0);
  expect(output).toEqual(["schema.ts is up to date"]);
});
