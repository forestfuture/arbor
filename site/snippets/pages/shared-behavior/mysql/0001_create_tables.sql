CREATE TABLE `products` (
  `id` CHAR(36) PRIMARY KEY,
  `name` VARCHAR(255) NOT NULL,
  `created_at` DATETIME(6) NOT NULL
) DEFAULT CHARSET=utf8mb4;
CREATE TABLE `invoices` (
  `id` CHAR(36) PRIMARY KEY,
  `total_cents` BIGINT NOT NULL,
  `created_at` DATETIME(6) NOT NULL
) DEFAULT CHARSET=utf8mb4;
