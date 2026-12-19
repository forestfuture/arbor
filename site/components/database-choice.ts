// The reader's database: the choice every Database picker shows, kept where Blume's view picker keeps
// its own, so a page's views open on it. Blume reads `?view=` for one page only and saves a choice only
// when the reader picks from its dropdown; this saves a database that a link names too.

/** The databases the guide's pages show, by their `<View>` titles, D1 first as the default. */
export const databases = ["D1", "Postgres", "MySQL", "SQLite"] as const;

type Database = (typeof databases)[number];

/** Blume's own key for the reader's view: Blume upgrades must keep it. */
export const storageKey = "blume-view";

/** The query parameter Blume's view picker reads and writes. */
export const viewParameter = "view";

export const isDatabase = (title: string | null | undefined): title is Database =>
  databases.some((database) => database === title);

/** The database the page's link names with `?view=`, if it names one. */
export const linkedDatabase = (): Database | undefined => {
  const title = new URLSearchParams(location.search).get(viewParameter);
  return isDatabase(title) ? title : undefined;
};

/** The database the reader chose last, if they chose one. */
export const storedDatabase = (): Database | undefined => {
  try {
    const title = localStorage.getItem(storageKey);
    return isDatabase(title) ? title : undefined;
  } catch {
    return undefined;
  }
};

export const rememberDatabase = (title: Database) => {
  try {
    localStorage.setItem(storageKey, title);
  } catch {
    // Storage can be off; the choice still holds on this page.
  }
};
