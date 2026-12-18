CREATE TABLE `blogs` (
  `id` CHAR(36) PRIMARY KEY,
  `updated_at` DATETIME(6)
) DEFAULT CHARSET=utf8mb4;
CREATE TABLE `articles` (
  `id` CHAR(36) PRIMARY KEY,
  `blog_id` CHAR(36) NOT NULL,
  `title` VARCHAR(255) NOT NULL,
  `updated_at` DATETIME(6),
  `last_commented_at` DATETIME(6),
  CONSTRAINT `fk_articles_blog_id` FOREIGN KEY (`blog_id`) REFERENCES `blogs` (`id`)
) DEFAULT CHARSET=utf8mb4;
CREATE TABLE `comments` (
  `id` CHAR(36) PRIMARY KEY,
  `article_id` CHAR(36) NOT NULL,
  `body` LONGTEXT NOT NULL,
  `updated_at` DATETIME(6),
  CONSTRAINT `fk_comments_article_id` FOREIGN KEY (`article_id`) REFERENCES `articles` (`id`)
) DEFAULT CHARSET=utf8mb4;
CREATE TABLE `users` (
  `id` CHAR(36) PRIMARY KEY,
  `name` VARCHAR(255) NOT NULL,
  `updated_at` DATETIME(6)
) DEFAULT CHARSET=utf8mb4;
CREATE TABLE `profiles` (
  `id` CHAR(36) PRIMARY KEY,
  `user_id` CHAR(36) NOT NULL,
  `bio` LONGTEXT,
  `updated_at` DATETIME(6),
  CONSTRAINT `fk_profiles_user_id` FOREIGN KEY (`user_id`) REFERENCES `users` (`id`)
) DEFAULT CHARSET=utf8mb4;
