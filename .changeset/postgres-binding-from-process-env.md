---
"@forestfuture/arbor": minor
---

On Node and Bun, a Postgres Model finds its database from the environment variable its binding names. With `adapter: postgresql({ binding: "DATABASE_URL" })` and `DATABASE_URL` set, `User.find(id)` works with no `withDatabase`: the first query opens a pool from the connection string, which never keeps the process running. A request database serves only when it was opened from the same connection string, or from a Pool built from it. With the variable unset, the only request database serves as before, and with none, a query throws `NoDatabase` naming the variable. D1 is unchanged. For adapters, `/adapter` exports `DatabaseLookup`, the one rule for finding a Model's database, and no longer exports `onlyRequested`, `workersEnv` or `WorkersEnv`.
