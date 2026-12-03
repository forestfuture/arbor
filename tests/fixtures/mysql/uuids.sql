-- ../sqlite/uuids.sql with CHAR(36) columns, where MySQL keeps a UUID.
CREATE TABLE devices (
  id CHAR(36) PRIMARY KEY,
  name VARCHAR(255),
  readings_count BIGINT NOT NULL DEFAULT 0,
  updated_at DATETIME(6)
);
-- A text foreign key (device_id), an integer one (level) and a polymorphic one (subject_type,
-- subject_id), each pointing at a UUID key (#563).
CREATE TABLE readings (
  id BIGINT AUTO_INCREMENT PRIMARY KEY,
  device_id VARCHAR(255),
  level BIGINT,
  subject_type VARCHAR(255),
  subject_id VARCHAR(255)
);
-- A text key (phones.id) pointed at by a uuid foreign key (calls.phone_id), counted (#588).
CREATE TABLE phones (
  id VARCHAR(255) PRIMARY KEY,
  calls_count BIGINT NOT NULL DEFAULT 0
);
CREATE TABLE calls (
  id BIGINT AUTO_INCREMENT PRIMARY KEY,
  phone_id CHAR(36)
);
