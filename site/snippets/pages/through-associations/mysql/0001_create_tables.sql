CREATE TABLE `authors` (
  `id` CHAR(36) PRIMARY KEY,
  `name` VARCHAR(255) NOT NULL
) DEFAULT CHARSET=utf8mb4;
CREATE TABLE `articles` (
  `id` CHAR(36) PRIMARY KEY,
  `author_id` CHAR(36) NOT NULL,
  `title` VARCHAR(255) NOT NULL,
  CONSTRAINT `fk_articles_author_id` FOREIGN KEY (`author_id`) REFERENCES `authors` (`id`)
) DEFAULT CHARSET=utf8mb4;
CREATE TABLE `tags` (
  `id` BIGINT AUTO_INCREMENT PRIMARY KEY,
  `name` VARCHAR(255) NOT NULL
) DEFAULT CHARSET=utf8mb4;
CREATE TABLE `taggings` (
  `id` BIGINT AUTO_INCREMENT PRIMARY KEY,
  `article_id` CHAR(36) NOT NULL,
  `tag_id` BIGINT NOT NULL,
  CONSTRAINT `fk_taggings_article_id` FOREIGN KEY (`article_id`) REFERENCES `articles` (`id`),
  CONSTRAINT `fk_taggings_tag_id` FOREIGN KEY (`tag_id`) REFERENCES `tags` (`id`)
) DEFAULT CHARSET=utf8mb4;
