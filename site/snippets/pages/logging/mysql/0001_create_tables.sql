CREATE TABLE `users` (
  `id` CHAR(36) PRIMARY KEY,
  `email` VARCHAR(255) NOT NULL,
  `iban` VARCHAR(255),
  `date_of_birth` VARCHAR(255)
) DEFAULT CHARSET=utf8mb4;
