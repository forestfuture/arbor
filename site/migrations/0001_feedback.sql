-- The guide's page ratings and comments (#245): one row for each answer a reader sends. A comment
-- is its own row, with the rating it came with, so a plain rating is a row with no comment.
CREATE TABLE feedback (
  id INTEGER PRIMARY KEY,
  path TEXT NOT NULL,
  title TEXT NOT NULL,
  helpful INTEGER NOT NULL CHECK (helpful IN (0, 1)),
  comment TEXT,
  created_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
);
