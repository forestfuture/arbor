PRAGMA defer_foreign_keys = true;

CREATE TABLE products_old AS SELECT * FROM products;
DROP TABLE products;

CREATE TABLE products (
  id TEXT PRIMARY KEY NOT NULL,
  name TEXT NOT NULL,
  price_cents INTEGER NOT NULL,
  created_at DATETIME NOT NULL,
  updated_at DATETIME NOT NULL
);
INSERT INTO products SELECT id, name, CAST(price_cents AS INTEGER), created_at, updated_at FROM products_old;
DROP TABLE products_old;
