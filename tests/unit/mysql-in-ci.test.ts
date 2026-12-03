import { expect, test } from "vite-plus/test";

// The MySQL projects are left out without MYSQL_URL, so a local run needs no server (#697).
// CI must run them, so there a missing MYSQL_URL fails here rather than passing without them.
test.runIf(process.env["CI"] !== undefined)(
  "CI gives the MySQL projects a server through MYSQL_URL",
  () => {
    expect(process.env["MYSQL_URL"], "the MySQL projects need MYSQL_URL in CI").toBeTruthy();
  },
);
