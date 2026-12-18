CREATE TABLE `products` (
  `id` CHAR(36) PRIMARY KEY,
  `public_id` VARCHAR(255),
  `name` VARCHAR(255) NOT NULL,
  `status` VARCHAR(255) NOT NULL DEFAULT 'draft',
  `archived` BIGINT NOT NULL DEFAULT 0,
  `metadata` LONGTEXT,
  `legacy_notes` LONGTEXT,
  `created_at` DATETIME(6) NOT NULL,
  `updated_at` DATETIME(6) NOT NULL
) DEFAULT CHARSET=utf8mb4;
CREATE TABLE `billing_accounts` (
  `id` CHAR(36) PRIMARY KEY,
  `email` VARCHAR(255) NOT NULL
) DEFAULT CHARSET=utf8mb4;
CREATE VIEW `product_counts` AS
  SELECT `status`, COUNT(*) AS `total` FROM `products` GROUP BY `status`;
