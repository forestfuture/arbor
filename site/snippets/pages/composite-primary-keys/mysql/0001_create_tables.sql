CREATE TABLE `articles` (
  `id` CHAR(36) PRIMARY KEY,
  `title` VARCHAR(255) NOT NULL
) DEFAULT CHARSET=utf8mb4;
CREATE TABLE `tags` (
  `id` BIGINT AUTO_INCREMENT PRIMARY KEY,
  `name` VARCHAR(255) NOT NULL
) DEFAULT CHARSET=utf8mb4;
CREATE TABLE `taggings` (
  `article_id` CHAR(36) NOT NULL,
  `tag_id` BIGINT NOT NULL,
  PRIMARY KEY (`article_id`, `tag_id`),
  CONSTRAINT `fk_taggings_article_id` FOREIGN KEY (`article_id`) REFERENCES `articles` (`id`),
  CONSTRAINT `fk_taggings_tag_id` FOREIGN KEY (`tag_id`) REFERENCES `tags` (`id`)
) DEFAULT CHARSET=utf8mb4;
CREATE INDEX index_taggings_on_tag_id ON `taggings` (`tag_id`);
CREATE TABLE `orders` (
  `shop_id` BIGINT NOT NULL,
  `id` BIGINT NOT NULL,
  `status` VARCHAR(255) NOT NULL DEFAULT 'open',
  PRIMARY KEY (`shop_id`, `id`)
) DEFAULT CHARSET=utf8mb4;
CREATE TABLE `line_items` (
  `id` CHAR(36) PRIMARY KEY,
  `shop_id` BIGINT NOT NULL,
  `order_id` BIGINT,
  `name` VARCHAR(255) NOT NULL,
  CONSTRAINT `fk_line_items_order` FOREIGN KEY (`shop_id`, `order_id`) REFERENCES `orders` (`shop_id`, `id`)
) DEFAULT CHARSET=utf8mb4;
