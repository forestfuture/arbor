// The standalone guide pages' projects (site/snippets/pages/<page>/): each committed schema.ts is what
// its migrations generate, so the pages' Models type-check against the tables the pages show.
import { describe, expect, test } from "vite-plus/test";
import { checkSchema, copyOfPage, standalonePages } from "../../support/page-projects.ts";
import { scratchDirs } from "../../support/scratch.ts";

const scratch = scratchDirs();

describe("the standalone pages' generated schemas", () => {
  test.each(standalonePages)("%s's schema is current", async (page) => {
    const cwd = copyOfPage(page, scratch("page-"));

    expect(await checkSchema(cwd)).toMatchObject({ code: 0 });
  });
});
