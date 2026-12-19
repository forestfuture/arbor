CREATE TABLE `authors` (
  `id` CHAR(36) PRIMARY KEY,
  `name` VARCHAR(255) NOT NULL,
  `email` VARCHAR(255) NOT NULL
) DEFAULT CHARSET=utf8mb4;
CREATE UNIQUE INDEX index_authors_on_email ON `authors` (`email`);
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
