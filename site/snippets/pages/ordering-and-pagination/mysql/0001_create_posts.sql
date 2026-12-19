CREATE TABLE `posts` (
  `id` CHAR(36) PRIMARY KEY,
  `title` VARCHAR(255) NOT NULL,
  `status` VARCHAR(255),
  `published_at` DATETIME(6),
  `created_at` DATETIME(6) NOT NULL,
  `updated_at` DATETIME(6) NOT NULL
) DEFAULT CHARSET=utf8mb4;
