// `arbor migrate`'s flags and help, and how they become MigrateOptions.
import { defineSubcommand } from "../subcommand.ts";
import { runMigrate } from "./command.ts";

/** `arbor migrate`: applies the pending migrations, to the local database or the real one. */
export const migrateSubcommand = defineSubcommand({
  options: {
    database: { type: "string" },
    remote: { type: "boolean" },
    check: { type: "boolean" },
    "mark-applied": { type: "boolean" },
    yes: { type: "boolean" },
    out: { type: "string" },
    models: { type: "string" },
  },
  usage: `  arbor migrate                       Apply pending migrations locally, then write src/db/schema.ts`,
  flagHelp: `Options for migrate:
  --database <name>   Migrate only this database; every one by default
  --remote            Migrate your remote databases instead, after asking you to type each one's name
  --yes               Don't ask first (with --remote); also how to migrate it without a terminal
  --check             Then check the schema instead of writing it: fail if it's out of date (for CI)
  --mark-applied      Record pending migrations as applied without running them, for ones another tool ran
  --out <file>        Write the schema here, as arbor schema does
  --models <dir>      Write ApplicationRecord here (src/models by default)`,
  action({ values, positionals }, print, fail) {
    if (positionals.length > 0) return fail(`Unexpected ${positionals[0]}`);
    const { help: _, "mark-applied": markApplied, ...options } = values;
    if (options.yes && !options.remote) return fail("--yes only goes with --remote");
    if (markApplied && options.check) {
      return fail("--check doesn't go with --mark-applied, which runs no migration");
    }
    return runMigrate({ ...options, markApplied }, print);
  },
});
