// Compiles a small app that emits declarations against each database's published types, and gives the errors (#948).
import { spawnSync } from "node:child_process";
import { cpSync, mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

/** The app's source: a schema as `arbor schema` writes one, its base class, and two Models. */
const source = (/** @type {string} */ database) => ({
  "db/schema.ts": `import { defineSchema, type ScopeStatic, type TableAttributes } from "@forestfuture/arbor";
import { ${database} } from "@forestfuture/arbor/${database}";

export const posts = {
  id: { type: "integer", null: false },
  userId: { type: "integer", null: false },
  status: "string",
} as const;
export const users = { id: { type: "integer", null: false } } as const;

export const schema = defineSchema({
  adapter: ${database}({ binding: "DB" }),
  tables: {
    posts: { attributes: posts, primaryKey: "id" },
    users: { attributes: users, primaryKey: "id" },
  },
  models: { Post: "posts", User: "users" },
  enumScopes: { Post: ["draft", "notDraft", "live", "notLive"] },
});

declare module "../models/post" {
  interface Post extends TableAttributes<typeof posts, (typeof Post)["attributes"]> {}
  namespace Post {
    export const draft: ScopeStatic<[]>;
    export const notDraft: ScopeStatic<[]>;
    export const live: ScopeStatic<[]>;
    export const notLive: ScopeStatic<[]>;
  }
}
declare module "../models/user" {
  interface User extends TableAttributes<typeof users, (typeof User)["attributes"]> {}
}
`,
  "models/application-record.ts": `import { Model } from "@forestfuture/arbor";
import { schema } from "../db/schema";

export abstract class ApplicationRecord extends Model {
  static override schema = schema;
}
`,
  "models/post.ts": `import { belongsTo } from "@forestfuture/arbor";
import { ApplicationRecord } from "./application-record";
import { User } from "./user";

export class Post extends ApplicationRecord {
  static override attributes = { status: { enum: ["draft", "live"] } } as const;

  user = belongsTo(User);
}
`,
  "models/user.ts": `import { hasMany } from "@forestfuture/arbor";
import { ApplicationRecord } from "./application-record";
import { Post } from "./post";

export class User extends ApplicationRecord {
  posts = hasMany(Post);
}
`,
});

const compilerOptions = {
  strict: true,
  declaration: true,
  emitDeclarationOnly: true,
  skipLibCheck: true, // the databases' drivers aren't installed in the app
  target: "es2024",
  module: "esnext",
  moduleResolution: "bundler",
  types: [],
  rootDir: "src",
  outDir: "out",
};

/** @type {(file: string, text: string) => void} */
function write(file, text) {
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, text);
}

/**
 * The compiler's errors for each database whose app doesn't compile. The app is outside the
 * workspace, where the package's name leads to its source, and there every type can be named.
 * @param {string} dist the built package's folder
 * @param {unknown} exports the published package.json's `exports`
 * @param {readonly string[]} databases the databases' entries, such as `d1`
 * @returns {{ database: string, errors: string }[]}
 */
export function emittedDeclarationErrors(dist, exports, databases) {
  const app = realpathSync(mkdtempSync(join(tmpdir(), "arbor-declarations-")));
  try {
    const installed = join(app, "node_modules/@forestfuture/arbor");
    cpSync(dist, join(installed, "dist"), { recursive: true });
    const manifest = { name: "@forestfuture/arbor", version: "0.0.0", type: "module", exports };
    write(join(installed, "package.json"), JSON.stringify(manifest));
    write(join(app, "tsconfig.json"), JSON.stringify({ compilerOptions, include: ["src"] }));
    const tsc = fileURLToPath(new URL("../node_modules/typescript/bin/tsc", import.meta.url));
    return databases.flatMap((database) => {
      for (const [file, text] of Object.entries(source(database))) {
        write(join(app, "src", file), text);
      }
      const { status, stdout, stderr } = spawnSync(process.execPath, [tsc, "--project", app], {
        cwd: app,
        encoding: "utf8",
      });
      return status === 0 ? [] : [{ database, errors: `${stdout}${stderr}`.trim() }];
    });
  } finally {
    rmSync(app, { recursive: true, force: true });
  }
}
