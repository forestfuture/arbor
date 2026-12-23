// The contenders a run compares. Raw `pg` comes first: every other result is checked against it.

/** One ORM at one version. */
export interface ContenderModule {
  /** Its name in the results, and its folder's in contenders/. */
  name: string;
  /** Its contender.ts, which exports `open`. */
  module: URL;
  /** The packages whose versions the results give, from its own install. */
  packages: readonly string[];
}

const packages = {
  pg: ["pg"],
  arbor: ["@forestfuture/arbor", "pg"],
  drizzle: ["drizzle-orm", "pg"],
  "prisma-7": ["@prisma/client", "@prisma/adapter-pg"],
};

export const contenders: readonly ContenderModule[] = Object.entries(packages).map(
  ([name, names]) => ({
    name,
    module: new URL(`../contenders/${name}/contender.ts`, import.meta.url),
    packages: names,
  }),
);
