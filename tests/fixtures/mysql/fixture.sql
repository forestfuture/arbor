-- The fixture schema (../migrations/db/0001_schema.sql) in MySQL's types, as ../postgres/fixture.sql
-- has it in Postgres's: each column the type of the attribute the tests read it as. Integer keys
-- are AUTO_INCREMENT, which the harness moves past rows a test seeds with their own keys.
CREATE TABLE users (
  id BIGINT AUTO_INCREMENT PRIMARY KEY,
  email VARCHAR(255) NOT NULL UNIQUE,
  role VARCHAR(255),
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  suspended BIGINT NOT NULL DEFAULT 0,
  age BIGINT,
  created_at DATETIME(6),
  updated_at DATETIME(6)
);
CREATE TABLE posts (
  id BIGINT AUTO_INCREMENT PRIMARY KEY,
  user_id BIGINT NOT NULL,
  title VARCHAR(255) NOT NULL,
  published BIGINT NOT NULL DEFAULT 0,
  created_at DATETIME(6),
  updated_at DATETIME(6),
  FOREIGN KEY (user_id) REFERENCES users (id)
);
-- A label compares exactly, as the other databases compare text, so where()'s properties hold (text-equality).
CREATE TABLE samples (
  id BIGINT AUTO_INCREMENT PRIMARY KEY,
  label LONGTEXT COLLATE utf8mb4_0900_bin,
  quantity BIGINT,
  ratio DOUBLE,
  enabled BIGINT,
  stamp DATETIME(6),
  settings JSON
);
CREATE TABLE accounts (
  id BIGINT AUTO_INCREMENT PRIMARY KEY,
  is_active BOOLEAN,
  external_account_id VARCHAR(255),
  html_url VARCHAR(255),
  user_id BIGINT,
  sha256_hash VARCHAR(255),
  person_identifier VARCHAR(255)
);
CREATE TABLE api_keys (
  id VARCHAR(255) PRIMARY KEY,
  label VARCHAR(255) NOT NULL,
  scopes VARCHAR(255),
  expires_at DATETIME(6),
  created_at DATETIME(6),
  updated_at DATETIME(6)
);
CREATE TABLE products (
  id BIGINT AUTO_INCREMENT PRIMARY KEY,
  name VARCHAR(255) NOT NULL,
  price_cents BIGINT NOT NULL CHECK (price_cents >= 0)
);
CREATE TABLE profiles (
  id BIGINT AUTO_INCREMENT PRIMARY KEY,
  user_id BIGINT NOT NULL,
  bio VARCHAR(255),
  FOREIGN KEY (user_id) REFERENCES users (id)
);
CREATE TABLE comments (
  id BIGINT AUTO_INCREMENT PRIMARY KEY,
  post_id BIGINT,
  body VARCHAR(255),
  FOREIGN KEY (post_id) REFERENCES posts (id)
);
CREATE TABLE json_values (
  id BIGINT AUTO_INCREMENT PRIMARY KEY,
  checked JSON,
  value JSON
);
