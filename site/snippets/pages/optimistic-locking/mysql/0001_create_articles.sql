CREATE TABLE `articles` (
  `id` CHAR(36) PRIMARY KEY,
  `title` VARCHAR(255) NOT NULL,
  `body` LONGTEXT,
  `lock_version` BIGINT NOT NULL DEFAULT 0,
  `updated_at` DATETIME(6)
) DEFAULT CHARSET=utf8mb4;
