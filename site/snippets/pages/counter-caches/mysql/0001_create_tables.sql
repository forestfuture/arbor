CREATE TABLE `articles` (
  `id` CHAR(36) PRIMARY KEY,
  `title` VARCHAR(255) NOT NULL,
  `comments_count` BIGINT NOT NULL DEFAULT 0,
  `updated_at` DATETIME(6)
) DEFAULT CHARSET=utf8mb4;
CREATE TABLE `comments` (
  `id` CHAR(36) PRIMARY KEY,
  `article_id` CHAR(36) NOT NULL,
  `body` LONGTEXT NOT NULL,
  CONSTRAINT `fk_comments_article_id` FOREIGN KEY (`article_id`) REFERENCES `articles` (`id`)
) DEFAULT CHARSET=utf8mb4;
CREATE TABLE `forums` (
  `id` CHAR(36) PRIMARY KEY,
  `reply_count` BIGINT NOT NULL DEFAULT 0
) DEFAULT CHARSET=utf8mb4;
CREATE TABLE `replies` (
  `id` CHAR(36) PRIMARY KEY,
  `forum_id` CHAR(36) NOT NULL,
  CONSTRAINT `fk_replies_forum_id` FOREIGN KEY (`forum_id`) REFERENCES `forums` (`id`)
) DEFAULT CHARSET=utf8mb4;
