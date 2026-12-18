CREATE TABLE `accounts` (
  `id` CHAR(36) PRIMARY KEY,
  `email` VARCHAR(255) NOT NULL,
  `handle` VARCHAR(255) NOT NULL,
  `plan` VARCHAR(255),
  `seats` BIGINT
) DEFAULT CHARSET=utf8mb4;
CREATE TABLE `invitations` (
  `id` CHAR(36) PRIMARY KEY,
  `email` VARCHAR(255) NOT NULL,
  `token` VARCHAR(255),
  `accepted_at` DATETIME(6)
) DEFAULT CHARSET=utf8mb4;
