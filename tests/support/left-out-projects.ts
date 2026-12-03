// The database projects that run only when a variable names their server, and the line a run prints for each one it leaves out (#695), so a local pass that never touched a server isn't silent.
import type { TestProjectInlineConfiguration } from "vite-plus";
import type { VitestPluginContext } from "vite-plus/test/node";

/** The projects that need one server, and the variable that names it. */
export interface ServerProjects {
  /**
   * The environment variable holding the server's address, such as `DATABASE_URL`, or the
   * variables any one of which can (`["MYSQL_URL", "MARIADB_URL"]`).
   */
  variable: string | readonly string[];
  /** What the variable holds, for the notice: "a Postgres server's connection string". */
  server: string;
  projects: TestProjectInlineConfiguration[];
}

type Env = Record<string, string | undefined>;

/** The group's variables, one or several. */
const variablesOf = ({ variable }: ServerProjects) =>
  typeof variable === "string" ? [variable] : variable;

const isSet = (group: ServerProjects, env: Env) =>
  variablesOf(group).some((variable) => (env[variable] ?? "") !== "");

/**
 * The group's projects when its variable names a server. Otherwise a project of each name with no
 * test files, so a run filtered to one still starts, and the notice says why it ran nothing.
 */
export function whenSet(
  group: ServerProjects,
  env: Env = process.env,
): TestProjectInlineConfiguration[] {
  if (isSet(group, env)) return group.projects;
  return group.projects.map((project) => ({ test: { name: nameOf(project), include: [] } }));
}

/** A project's name, written as a string or as a label with a color. */
function nameOf(project: TestProjectInlineConfiguration): string {
  const name = project.test?.name;
  return typeof name === "object" ? name.label : (name ?? "");
}

/** Whether a `--project` pattern, where `*` matches anything, names the project. */
function isMatch(pattern: string, name: string): boolean {
  const source = pattern
    .split("*")
    .map((part) => part.replace(/[.+?^${}()|[\]\\]/g, "\\$&"))
    .join(".*");
  return new RegExp(`^${source}$`).test(name);
}

/** Whether the run's `--project` filters, if any, would have run the project. */
function isSelected(name: string, filters: readonly string[]): boolean {
  const excluded = filters.filter((filter) => filter.startsWith("!"));
  if (excluded.some((filter) => isMatch(filter.slice(1), name))) return false;
  const included = filters.filter((filter) => !filter.startsWith("!"));
  return included.length === 0 || included.some((filter) => isMatch(filter, name));
}

/** One line for each project the run would have run but leaves out, naming its variable. */
export function leftOutLines(
  groups: readonly ServerProjects[],
  env: Env,
  filters: readonly string[],
): string[] {
  return groups
    .filter((group) => !isSet(group, env))
    .flatMap((group) =>
      group.projects
        .map(nameOf)
        .filter((name) => isSelected(name, filters))
        .map(
          (name) =>
            `${name} left out: set ${variablesOf(group).join(" or ")} to ${group.server} to run it.`,
        ),
    );
}

/**
 * A plugin that prints the run's left-out projects when Vitest starts. Vitest configures it once
 * for each project, so it prints only the first time.
 */
export function leftOutNotice(groups: readonly ServerProjects[], env: Env = process.env) {
  let printed = false;
  return {
    name: "arbor:left-out-projects",
    configureVitest({ vitest }: VitestPluginContext): void {
      if (printed) return;
      printed = true;
      for (const line of leftOutLines(groups, env, vitest.config.project ?? [])) {
        vitest.logger.log(line);
      }
    },
  };
}
