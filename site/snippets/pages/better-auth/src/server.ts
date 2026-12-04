// src/server.ts: a Bun server answering Better Auth's routes, its queries going through your SQLite file.
import { withDatabase } from "@forestfuture/arbor";
import { connect } from "@forestfuture/arbor/sqlite";
import { auth } from "./auth";

const db = connect("storage/development.sqlite3");

export default {
  fetch(request: Request): Promise<Response> {
    return withDatabase(db, () => auth.handler(request));
  },
};
