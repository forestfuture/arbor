CREATE TABLE `articles` (
  `id` CHAR(36) PRIMARY KEY,
  `title` VARCHAR(255) NOT NULL,
  `slug` VARCHAR(255) NOT NULL UNIQUE,
  `body` LONGTEXT,
  `updated_at` DATETIME(6)
) DEFAULT CHARSET=utf8mb4;
