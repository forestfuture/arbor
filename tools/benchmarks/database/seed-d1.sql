-- seed.sql's rows, in SQLite's SQL, each time as the ISO text toISOString() writes.
WITH RECURSIVE numbers (n) AS (SELECT 1 UNION ALL SELECT n + 1 FROM numbers WHERE n < :authors)
INSERT INTO authors (id, name, email, created_at)
SELECT n, 'Author ' || n, 'author-' || n || '@example.com',
  strftime('%Y-%m-%dT%H:%M:%fZ', '2026-01-01', '+' || n || ' minutes')
FROM numbers;

WITH RECURSIVE numbers (n) AS (SELECT 1 UNION ALL SELECT n + 1 FROM numbers WHERE n < :authors * :postsPerAuthor)
INSERT INTO posts (id, author_id, title, body, published, created_at)
SELECT n, (n - 1) / :postsPerAuthor + 1, 'Post ' || n,
  replace(hex(zeroblob(4)), '0', 'What post ' || n || ' says. '), n % 4 <> 0,
  strftime('%Y-%m-%dT%H:%M:%fZ', '2026-01-01', '+' || n || ' minutes')
FROM numbers;

WITH RECURSIVE numbers (n) AS (SELECT 1 UNION ALL SELECT n + 1 FROM numbers WHERE n < :authors * :postsPerAuthor * :commentsPerPost)
INSERT INTO comments (id, post_id, body, created_at)
SELECT n, (n - 1) / :commentsPerPost + 1, 'What comment ' || n || ' says.',
  strftime('%Y-%m-%dT%H:%M:%fZ', '2026-01-01', '+' || n || ' seconds')
FROM numbers;
