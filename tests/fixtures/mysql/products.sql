-- The table the built /mysql entry writes to in workerd and under Bun (../workerd/mysql/worker.ts, ../bun/mysql-app.ts).
CREATE TABLE products (
  id BIGINT AUTO_INCREMENT PRIMARY KEY,
  title VARCHAR(255) NOT NULL UNIQUE
);
