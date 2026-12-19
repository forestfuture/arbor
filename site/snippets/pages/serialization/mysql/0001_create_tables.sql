CREATE TABLE `accounts` (
  `id` CHAR(36) PRIMARY KEY,
  `email` VARCHAR(255) NOT NULL,
  `password_digest` VARCHAR(255),
  `api_key` VARCHAR(255),
  `iban` VARCHAR(255),
  `created_at` DATETIME(6) NOT NULL,
  `updated_at` DATETIME(6) NOT NULL
) DEFAULT CHARSET=utf8mb4;

CREATE TABLE `orders` (
  `id` CHAR(36) PRIMARY KEY,
  `account_id` CHAR(36) NOT NULL,
  `reference` VARCHAR(255) NOT NULL,
  `total_cents` BIGINT NOT NULL,
  `created_at` DATETIME(6) NOT NULL,
  `updated_at` DATETIME(6) NOT NULL,
  CONSTRAINT `fk_orders_account_id` FOREIGN KEY (`account_id`) REFERENCES `accounts` (`id`)
) DEFAULT CHARSET=utf8mb4;
