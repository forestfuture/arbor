CREATE TABLE `users` (
  `id` CHAR(36) PRIMARY KEY,
  `email` VARCHAR(255) NOT NULL
) DEFAULT CHARSET=utf8mb4;
CREATE UNIQUE INDEX index_users_on_email ON `users` (`email`);
