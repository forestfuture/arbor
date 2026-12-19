CREATE TABLE `users` (
  `id` CHAR(36) PRIMARY KEY,
  `email` VARCHAR(255) NOT NULL UNIQUE,
  `password_digest` VARCHAR(255),
  `auth_token` VARCHAR(255) UNIQUE,
  `created_at` DATETIME(6) NOT NULL,
  `updated_at` DATETIME(6) NOT NULL
) DEFAULT CHARSET=utf8mb4;

CREATE TABLE `admins` (
  `id` CHAR(36) PRIMARY KEY,
  `email` VARCHAR(255) NOT NULL UNIQUE,
  `password_digest` VARCHAR(255),
  `created_at` DATETIME(6) NOT NULL,
  `updated_at` DATETIME(6) NOT NULL
) DEFAULT CHARSET=utf8mb4;
