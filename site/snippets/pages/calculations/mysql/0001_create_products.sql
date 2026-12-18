CREATE TABLE `products` (
  `id` CHAR(36) PRIMARY KEY,
  `name` VARCHAR(255) NOT NULL,
  `price_cents` BIGINT NOT NULL,
  `is_available` BOOLEAN NOT NULL,
  `created_at` DATETIME(6) NOT NULL,
  `updated_at` DATETIME(6) NOT NULL
) DEFAULT CHARSET=utf8mb4;
