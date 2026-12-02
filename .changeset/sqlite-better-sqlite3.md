---
"@forestfuture/arbor": patch
---

The `/sqlite` entry can open a file with better-sqlite3 in place of `node:sqlite`: name it with `sqlite({ binding: "DATABASE_URL", driver: "better-sqlite3" })` and `connect(path, { driver: "better-sqlite3" })`, or pass `connect` a better-sqlite3 `Database` you opened. It's an optional peer dependency at `^13`, loaded only when a driver names it, and a missing install says to add it. Both drivers store the same values, and better-sqlite3 refuses a `file:` URL, which it would open as a file of that name.
