// The /mysql adapter's two writers (#698): MySQL's, the adapter's own, and MariaDB's, which a database uses once its server's VERSION() says it's MariaDB.
import { MariadbWriter, MysqlWriter, type SqlWriter } from "@forestfuture/arbor/adapter";

/** MySQL's writer: the adapter's, which writes a statement before its database is known. */
export const mysqlWriter = new MysqlWriter();

const mariadbWriter = new MariadbWriter();

/** The writer for a server whose `VERSION()` is `version`: MariaDB's names it (`10.11.9-MariaDB`). */
export function writerFor(version: string): SqlWriter {
  return /mariadb/i.test(version) ? mariadbWriter : mysqlWriter;
}
