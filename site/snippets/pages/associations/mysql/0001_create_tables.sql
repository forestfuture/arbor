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
  `published` BOOLEAN NOT NULL DEFAULT FALSE,
  CONSTRAINT `fk_articles_author_id` FOREIGN KEY (`author_id`) REFERENCES `authors` (`id`)
) DEFAULT CHARSET=utf8mb4;
CREATE TABLE `comments` (
  `id` CHAR(36) PRIMARY KEY,
  `article_id` CHAR(36) NOT NULL,
  `body` LONGTEXT NOT NULL,
  CONSTRAINT `fk_comments_article_id` FOREIGN KEY (`article_id`) REFERENCES `articles` (`id`)
) DEFAULT CHARSET=utf8mb4;
CREATE TABLE `categories` (
  `id` CHAR(36) PRIMARY KEY,
  `name` VARCHAR(255) NOT NULL,
  `parent_id` CHAR(36),
  CONSTRAINT `fk_categories_parent_id` FOREIGN KEY (`parent_id`) REFERENCES `categories` (`id`)
) DEFAULT CHARSET=utf8mb4;
CREATE TABLE `photos` (
  `id` CHAR(36) PRIMARY KEY,
  `title` VARCHAR(255) NOT NULL
) DEFAULT CHARSET=utf8mb4;
CREATE TABLE `videos` (
  `id` CHAR(36) PRIMARY KEY,
  `title` VARCHAR(255) NOT NULL
) DEFAULT CHARSET=utf8mb4;
CREATE TABLE `likes` (
  `id` CHAR(36) PRIMARY KEY,
  `likeable_type` VARCHAR(255) NOT NULL,
  `likeable_id` CHAR(36) NOT NULL
) DEFAULT CHARSET=utf8mb4;
CREATE INDEX index_profiles_on_author_id ON `profiles` (`author_id`);
CREATE INDEX index_articles_on_author_id ON `articles` (`author_id`);
CREATE INDEX index_comments_on_article_id ON `comments` (`article_id`);
CREATE INDEX index_categories_on_parent_id ON `categories` (`parent_id`);
CREATE INDEX index_likes_on_likeable ON `likes` (`likeable_type`, `likeable_id`);
