CREATE TABLE `tickets` (
  `id` CHAR(36) PRIMARY KEY,
  `title` VARCHAR(255) NOT NULL,
  `status` VARCHAR(255),
  `priority` BIGINT
) DEFAULT CHARSET=utf8mb4;
CREATE TABLE `conversations` (
  `id` CHAR(36) PRIMARY KEY,
  `status` VARCHAR(255),
  `comments` VARCHAR(255)
) DEFAULT CHARSET=utf8mb4;
CREATE TABLE `surveys` (
  `id` CHAR(36) PRIMARY KEY,
  `answer` VARCHAR(255)
) DEFAULT CHARSET=utf8mb4;
CREATE TABLE `tasks` (
  `id` CHAR(36) PRIMARY KEY,
  `state` VARCHAR(255) NOT NULL CHECK (`state` IN ('open', 'done'))
) DEFAULT CHARSET=utf8mb4;
