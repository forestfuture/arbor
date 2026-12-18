CREATE TABLE `posts` (
  `id` CHAR(36) PRIMARY KEY,
  `title` VARCHAR(255) NOT NULL,
  `published_at` DATETIME(6)
) DEFAULT CHARSET=utf8mb4;
CREATE TABLE `products` (
  `id` CHAR(36) PRIMARY KEY,
  `name` VARCHAR(255) NOT NULL,
  `is_available` BOOLEAN NOT NULL
) DEFAULT CHARSET=utf8mb4;
