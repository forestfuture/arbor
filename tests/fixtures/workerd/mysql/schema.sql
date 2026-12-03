-- The table the /mysql fixture Worker (worker.ts) writes to.
CREATE TABLE products (
  id BIGINT AUTO_INCREMENT PRIMARY KEY,
  title VARCHAR(255) NOT NULL UNIQUE
);
