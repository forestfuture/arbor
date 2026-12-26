CREATE TABLE `users` (
  `id` CHAR(36) PRIMARY KEY,
  `email` VARCHAR(255) NOT NULL,
  `is_active` BOOLEAN NOT NULL DEFAULT TRUE
) DEFAULT CHARSET=utf8mb4;
CREATE UNIQUE INDEX index_users_on_email ON `users` (`email`);
CREATE TABLE `posts` (
  `id` CHAR(36) PRIMARY KEY,
  `user_id` CHAR(36) NOT NULL,
  `title` VARCHAR(255) NOT NULL,
  `published_at` DATETIME(6),
  CONSTRAINT `fk_posts_user_id` FOREIGN KEY (`user_id`) REFERENCES `users` (`id`)
) DEFAULT CHARSET=utf8mb4;
CREATE TABLE `articles` (
  `id` CHAR(36) PRIMARY KEY,
  `title` VARCHAR(255) NOT NULL,
  `view_count` BIGINT NOT NULL DEFAULT 0,
  `is_pinned` BOOLEAN NOT NULL DEFAULT FALSE,
  `viewed_at` DATETIME(6),
  `discarded_at` DATETIME(6),
  `updated_at` DATETIME(6)
) DEFAULT CHARSET=utf8mb4;
CREATE TABLE `labels` (
  `id` CHAR(36) PRIMARY KEY,
  `name` VARCHAR(255) NOT NULL,
  `color` VARCHAR(255)
) DEFAULT CHARSET=utf8mb4;
CREATE UNIQUE INDEX index_labels_on_name ON `labels` (`name`);
