CREATE TABLE `users` (
  `id` VARCHAR(64) COLLATE utf8mb4_bin PRIMARY KEY,
  `name` LONGTEXT COLLATE utf8mb4_bin NOT NULL,
  `email` VARCHAR(255) COLLATE utf8mb4_bin NOT NULL,
  `email_verified` BOOLEAN NOT NULL,
  `image` LONGTEXT COLLATE utf8mb4_bin,
  `created_at` DATETIME(6) NOT NULL,
  `updated_at` DATETIME(6) NOT NULL
) DEFAULT CHARSET=utf8mb4;
CREATE UNIQUE INDEX index_users_on_email ON `users` (`email`);
CREATE TABLE `sessions` (
  `id` VARCHAR(64) COLLATE utf8mb4_bin PRIMARY KEY,
  `expires_at` DATETIME(6) NOT NULL,
  `token` VARCHAR(255) COLLATE utf8mb4_bin NOT NULL,
  `created_at` DATETIME(6) NOT NULL,
  `updated_at` DATETIME(6) NOT NULL,
  `ip_address` LONGTEXT COLLATE utf8mb4_bin,
  `user_agent` LONGTEXT COLLATE utf8mb4_bin,
  `user_id` VARCHAR(64) COLLATE utf8mb4_bin NOT NULL,
  CONSTRAINT `fk_sessions_user_id` FOREIGN KEY (`user_id`) REFERENCES `users` (`id`) ON DELETE CASCADE
) DEFAULT CHARSET=utf8mb4;
CREATE UNIQUE INDEX index_sessions_on_token ON `sessions` (`token`);
CREATE INDEX index_sessions_on_user_id ON `sessions` (`user_id`);
CREATE TABLE `accounts` (
  `id` VARCHAR(64) COLLATE utf8mb4_bin PRIMARY KEY,
  `account_id` LONGTEXT COLLATE utf8mb4_bin NOT NULL,
  `provider_id` LONGTEXT COLLATE utf8mb4_bin NOT NULL,
  `user_id` VARCHAR(64) COLLATE utf8mb4_bin NOT NULL,
  `access_token` LONGTEXT COLLATE utf8mb4_bin,
  `refresh_token` LONGTEXT COLLATE utf8mb4_bin,
  `id_token` LONGTEXT COLLATE utf8mb4_bin,
  `access_token_expires_at` DATETIME(6),
  `refresh_token_expires_at` DATETIME(6),
  `scope` LONGTEXT COLLATE utf8mb4_bin,
  `password` LONGTEXT COLLATE utf8mb4_bin,
  `created_at` DATETIME(6) NOT NULL,
  `updated_at` DATETIME(6) NOT NULL,
  CONSTRAINT `fk_accounts_user_id` FOREIGN KEY (`user_id`) REFERENCES `users` (`id`) ON DELETE CASCADE
) DEFAULT CHARSET=utf8mb4;
CREATE INDEX index_accounts_on_user_id ON `accounts` (`user_id`);
CREATE TABLE `verifications` (
  `id` VARCHAR(64) COLLATE utf8mb4_bin PRIMARY KEY,
  `identifier` VARCHAR(255) COLLATE utf8mb4_bin NOT NULL,
  `value` LONGTEXT COLLATE utf8mb4_bin NOT NULL,
  `expires_at` DATETIME(6) NOT NULL,
  `created_at` DATETIME(6) NOT NULL,
  `updated_at` DATETIME(6) NOT NULL
) DEFAULT CHARSET=utf8mb4;
CREATE INDEX index_verifications_on_identifier ON `verifications` (`identifier`);
