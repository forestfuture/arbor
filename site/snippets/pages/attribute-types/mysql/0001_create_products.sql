CREATE TABLE `products` (
  `id` CHAR(36) PRIMARY KEY,
  `name` VARCHAR(255) NOT NULL,
  `price` DECIMAL(10, 2) NOT NULL,
  `weight_kg` DOUBLE,
  `stock` BIGINT NOT NULL,
  `in_stock` BOOLEAN NOT NULL,
  `launches_on` DATE,
  `opens_at` TIME(6),
  `details` JSON,
  `photo` LONGBLOB,
  `created_at` DATETIME(6) NOT NULL,
  `updated_at` DATETIME(6) NOT NULL
) DEFAULT CHARSET=utf8mb4;
