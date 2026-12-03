-- ../sqlite/generated-ids.sql in MySQL's types: text keys made in code.
CREATE TABLE notebooks (
  id VARCHAR(255) PRIMARY KEY NOT NULL,
  title VARCHAR(255),
  color VARCHAR(255),
  slug VARCHAR(255) UNIQUE
);
CREATE TABLE notes (
  id VARCHAR(255) PRIMARY KEY NOT NULL,
  notebook_id VARCHAR(255),
  body VARCHAR(255),
  FOREIGN KEY (notebook_id) REFERENCES notebooks (id)
);
