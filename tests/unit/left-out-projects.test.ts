import { describe, expect, test } from "vite-plus/test";
import type { VitestPluginContext } from "vite-plus/test/node";
import {
  leftOutLines,
  leftOutNotice,
  whenSet,
  type ServerProjects,
} from "../support/left-out-projects.ts";

const postgres: ServerProjects = {
  variable: "DATABASE_URL",
  server: "a Postgres server's connection string",
  projects: [{ test: { name: "conformance:pg" } }, { test: { name: "integration:pg" } }],
};

/** A plugin context with the projects a run was filtered to, and the lines its logger heard. */
function runFiltered(filters: string[]): { context: VitestPluginContext; logged: string[] } {
  const logged: string[] = [];
  const vitest = {
    config: { project: filters },
    logger: { log: (line: string) => logged.push(line) },
  };
  return { context: { vitest } as unknown as VitestPluginContext, logged };
}

// A local run leaves out a database project whose server no variable names, and says so (#695).
describe("database projects that need a server", () => {
  test("run when their variable names a server", () => {
    const names = whenSet(postgres, { DATABASE_URL: "postgres://localhost/test" }).map(
      (project) => project.test?.name,
    );

    expect(names).toEqual(["conformance:pg", "integration:pg"]);
  });

  // So a run filtered to one still starts, and prints why it ran nothing.
  test("are left out when their variable is unset or empty, each name kept with no test files", () => {
    const placeholders = [
      { test: { name: "conformance:pg", include: [] } },
      { test: { name: "integration:pg", include: [] } },
    ];

    expect(whenSet(postgres, {})).toEqual(placeholders);
    expect(whenSet(postgres, { DATABASE_URL: "" })).toEqual(placeholders);
  });

  test("a left-out project gets one line naming it and the variable that turns it on", () => {
    expect(leftOutLines([postgres], {}, [])).toEqual([
      "conformance:pg left out: set DATABASE_URL to a Postgres server's connection string to run it.",
      "integration:pg left out: set DATABASE_URL to a Postgres server's connection string to run it.",
    ]);
  });

  test("a project whose variable is set gets no line", () => {
    expect(leftOutLines([postgres], { DATABASE_URL: "postgres://localhost/test" }, [])).toEqual([]);
  });

  test("a run filtered to other projects gets no line", () => {
    expect(leftOutLines([postgres], {}, ["unit"])).toEqual([]);
    expect(leftOutLines([postgres], {}, ["!*pg"])).toEqual([]);
  });

  test("a run filtered to a left-out project, by name or pattern, gets its line", () => {
    expect(leftOutLines([postgres], {}, ["conformance:*"])).toEqual([
      "conformance:pg left out: set DATABASE_URL to a Postgres server's connection string to run it.",
    ]);
    expect(leftOutLines([postgres], {}, ["!conformance:pg"])).toHaveLength(1);
  });

  // The MySQL adapter's own tests run on either server (#698).
  test("a group that either of two variables turns on runs when one is set, and its line names both", () => {
    const either: ServerProjects = {
      variable: ["MYSQL_URL", "MARIADB_URL"],
      server: "a MySQL or MariaDB server's connection string",
      projects: [{ test: { name: "integration:mysql" } }],
    };
    const ran = (env: Record<string, string>) =>
      whenSet(either, env).map((project) => project.test?.include);

    expect(ran({ MARIADB_URL: "mysql://localhost/test" })).toEqual([undefined]);
    expect(ran({ MYSQL_URL: "mysql://localhost/test" })).toEqual([undefined]);
    expect(ran({})).toEqual([[]]);
    expect(leftOutLines([either], {}, [])).toEqual([
      "integration:mysql left out: set MYSQL_URL or MARIADB_URL to a MySQL or MariaDB server's connection string to run it.",
    ]);
  });

  test("the notice is printed once a run, though Vitest configures each project", () => {
    const { context, logged } = runFiltered([]);
    const plugin = leftOutNotice([postgres], {});

    plugin.configureVitest(context);
    plugin.configureVitest(context);

    expect(logged).toHaveLength(2);
  });
});
