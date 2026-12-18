CREATE TABLE `authors` (
  `id` CHAR(36) PRIMARY KEY,
  `name` VARCHAR(255) NOT NULL
) DEFAULT CHARSET=utf8mb4;
CREATE TABLE `profiles` (
  `id` CHAR(36) PRIMARY KEY,
  `author_id` CHAR(36) NOT NULL,
  `bio` LONGTEXT,
  CONSTRAINT `fk_profiles_author_id` FOREIGN KEY (`author_id`) REFERENCES `authors` (`id`)
) DEFAULT CHARSET=utf8mb4;
CREATE TABLE `articles` (
  `id` CHAR(36) PRIMARY KEY,
  `author_id` CHAR(36) NOT NULL,
  `title` VARCHAR(255) NOT NULL,
  CONSTRAINT `fk_articles_author_id` FOREIGN KEY (`author_id`) REFERENCES `authors` (`id`)
) DEFAULT CHARSET=utf8mb4;
CREATE TABLE `comments` (
  `id` CHAR(36) PRIMARY KEY,
  `article_id` CHAR(36) NOT NULL,
  `body` LONGTEXT NOT NULL,
  CONSTRAINT `fk_comments_article_id` FOREIGN KEY (`article_id`) REFERENCES `articles` (`id`)
) DEFAULT CHARSET=utf8mb4;
CREATE TABLE `bookmarks` (
  `id` CHAR(36) PRIMARY KEY,
  `article_ref` VARCHAR(255) NOT NULL
) DEFAULT CHARSET=utf8mb4;
