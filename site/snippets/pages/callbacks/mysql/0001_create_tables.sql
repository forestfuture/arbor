CREATE TABLE `orders` (
  `id` CHAR(36) PRIMARY KEY,
  `number` VARCHAR(255) NOT NULL,
  `status` VARCHAR(255) NOT NULL DEFAULT 'pending',
  `email` VARCHAR(255) NOT NULL,
  `total_cents` BIGINT NOT NULL,
  `is_suspended` BOOLEAN NOT NULL DEFAULT FALSE,
  `placed_at` DATETIME(6)
) DEFAULT CHARSET=utf8mb4;
CREATE UNIQUE INDEX index_orders_on_number ON `orders` (`number`);
CREATE TABLE `users` (
  `id` CHAR(36) PRIMARY KEY,
  `email` VARCHAR(255) NOT NULL
) DEFAULT CHARSET=utf8mb4;
CREATE TABLE `articles` (
  `id` CHAR(36) PRIMARY KEY,
  `title` VARCHAR(255) NOT NULL,
  `updated_at` DATETIME(6)
) DEFAULT CHARSET=utf8mb4;
CREATE TABLE `invoices` (
  `id` CHAR(36) PRIMARY KEY,
  `country` VARCHAR(255) NOT NULL,
  `currency` VARCHAR(255),
  `total_cents` BIGINT NOT NULL DEFAULT 0
) DEFAULT CHARSET=utf8mb4;
