// The contenders a run compares. Raw `pg` comes first: every other result is checked against it.

/** One ORM at one version: its name in the results, and its module, which exports `open`. */
export interface ContenderModule {
  name: string;
  module: URL;
}

export const contenders: readonly ContenderModule[] = ["pg", "arbor", "drizzle", "prisma-7"].map(
  (name) => ({
    name,
    module: new URL(`../contenders/${name}/contender.ts`, import.meta.url),
  }),
);
