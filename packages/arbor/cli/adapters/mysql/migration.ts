// A generated migration's SQL, in MySQL's and MariaDB's own types: every name in backticks, utf8mb4 tables, CHAR(36) keys made in code or AUTO_INCREMENT ones, and foreign keys as constraints of their own.
import { createHash } from "node:crypto";
import {
  migrationSql,
  quotedName,
  type MigrationChange,
  type MigrationDialect,
  type MigrationResult,
} from "@forestfuture/arbor/cli";
import { quoted } from "./schema.ts";

/** The most characters a name can have. */
const longestName = 64;

/**
 * A reference's foreign key's name, which removing the reference drops first: `fk_<table>_<column>`,
 * or past MySQL's limit, a digest of both, so the two migrations still name the same key.
 */
function foreignKeyName(table: string, column: string): string {
  const name = `fk_${table}_${column}`;
  if (name.length <= longestName) return name;
  return `fk_${createHash("sha256").update(`${table}.${column}`).digest("hex").slice(0, 20)}`;
}

/** MySQL's and MariaDB's SQL for a generated migration. */
const mysql: MigrationDialect = {
  // Each name is quoted, as the words each version reserves differ.
  reserved: new Set(),
  quote: quoted,
  types: {
    // Indexed and unique columns need a length, which TEXT doesn't have.
    string: "VARCHAR(255)",
    // An integer attribute holds any safe integer, which INT's 32 bits can't.
    integer: "BIGINT",
    real: "DOUBLE",
    decimal: "DECIMAL",
    boolean: "BOOLEAN",
    datetime: "DATETIME(6)",
    date: "DATE",
    time: "TIME(6)",
    json: "JSON",
    binary: "LONGBLOB",
  },
  // A bare DECIMAL is DECIMAL(10, 0), which rounds every value to a whole number.
  unsized: { decimal: "DECIMAL(65, 30)" },
  // A UUID made in code, as `generateId` makes it (ADR-0013), or one the database counts.
  key: (integerId) =>
    integerId ? "`id` BIGINT AUTO_INCREMENT PRIMARY KEY" : "`id` CHAR(36) PRIMARY KEY",
  tableOptions: " DEFAULT CHARSET=utf8mb4",
  // MariaDB ignores a REFERENCES in a column's definition.
  foreignKeyName,
  timestampType: "DATETIME(6)",
  guessedKeyType: "CHAR(36)",
  // Adding a NOT NULL column without a default isn't refused: MySQL fills the rows a table has
  // with an empty value, and refuses a date only there.
  // A reference's foreign key goes first, as its column can't be dropped while it has one.
  dropColumn: (table, column, arg) => {
    const name = quotedName(mysql, table);
    const key =
      arg.type === "references"
        ? `ALTER TABLE ${name} DROP FOREIGN KEY ${quoted(foreignKeyName(table, column))};\n`
        : "";
    return `${key}ALTER TABLE ${name} DROP COLUMN ${quoted(column)};\n`;
  },
};

/** A migration's SQL, for MySQL and MariaDB, with a note for each key type it guessed. */
export function migration(change: MigrationChange): MigrationResult {
  return migrationSql(change, mysql);
}
