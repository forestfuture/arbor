CREATE TABLE `accounts` (
  `id` CHAR(36) PRIMARY KEY,
  `email` VARCHAR(255) NOT NULL,
  `handle` VARCHAR(255) NOT NULL,
  `plan` VARCHAR(255),
  `seats` BIGINT,
  `website` VARCHAR(255),
  `is_company` BOOLEAN,
  `company_name` VARCHAR(255)
) DEFAULT CHARSET=utf8mb4;
CREATE UNIQUE INDEX index_accounts_on_email ON `accounts` (`email`);
CREATE TABLE `events` (
  `id` CHAR(36) PRIMARY KEY,
  `starts_at` DATETIME(6) NOT NULL,
  `ends_at` DATETIME(6) NOT NULL
) DEFAULT CHARSET=utf8mb4;
CREATE TABLE `invoices` (
  `id` CHAR(36) PRIMARY KEY,
  `total` BIGINT NOT NULL,
  `currency` VARCHAR(255) NOT NULL
) DEFAULT CHARSET=utf8mb4;
CREATE TABLE `members` (
  `id` CHAR(36) PRIMARY KEY,
  `email` VARCHAR(255) NOT NULL,
  `password` VARCHAR(255),
  `invite_code` VARCHAR(255)
) DEFAULT CHARSET=utf8mb4;
CREATE TABLE `playlists` (
  `id` CHAR(36) PRIMARY KEY,
  `name` VARCHAR(255) NOT NULL
) DEFAULT CHARSET=utf8mb4;
CREATE TABLE `tracks` (
  `id` CHAR(36) PRIMARY KEY,
  `playlist_id` CHAR(36) NOT NULL,
  `title` VARCHAR(255) NOT NULL,
  CONSTRAINT `fk_tracks_playlist_id` FOREIGN KEY (`playlist_id`) REFERENCES `playlists` (`id`)
) DEFAULT CHARSET=utf8mb4;
CREATE TABLE `bookings` (
  `id` CHAR(36) PRIMARY KEY,
  `starts_at` DATETIME(6) NOT NULL,
  `ends_at` DATETIME(6) NOT NULL
) DEFAULT CHARSET=utf8mb4;
CREATE TABLE `products` (
  `id` CHAR(36) PRIMARY KEY,
  `name` VARCHAR(255) NOT NULL,
  `price_cents` BIGINT NOT NULL,
  `created_at` DATETIME(6)
) DEFAULT CHARSET=utf8mb4;
