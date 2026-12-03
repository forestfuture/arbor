// MariaDB's SQL (#698): MySQL's, with what MariaDB writes its own way.
import { MysqlWriter } from "./mysql-writer.ts";

/** Writes MariaDB's SQL. */
export class MariadbWriter extends MysqlWriter {
  /** MariaDB's binary collation with no padding: MariaDB 10.11 has no `utf8mb4_0900_bin`. */
  override readonly exactCollation: string = "utf8mb4_nopad_bin";

  /** MariaDB's JSON is LONGTEXT in a binary collation, compared as the text it holds. */
  override readonly isJsonText: boolean = true;
}
