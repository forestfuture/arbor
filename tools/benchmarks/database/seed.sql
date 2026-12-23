-- The rows every run starts with. The harness replaces each :name with a number (harness/database.ts).
-- No two posts share a created_at, so an order by it is the same for every contender.
INSERT INTO authors (name, email, created_at)
SELECT 'Author ' || n, 'author-' || n || '@example.com', TIMESTAMPTZ '2026-01-01 00:00:00Z' + n * INTERVAL '1 minute'
FROM generate_series(1, :authors) AS n;

INSERT INTO posts (author_id, title, body, published, created_at)
SELECT (n - 1) / :postsPerAuthor + 1, 'Post ' || n, repeat('What post ' || n || ' says. ', 8), n % 4 <> 0,
  TIMESTAMPTZ '2026-01-01 00:00:00Z' + n * INTERVAL '1 minute'
FROM generate_series(1, :authors * :postsPerAuthor) AS n;

INSERT INTO comments (post_id, body, created_at)
SELECT (n - 1) / :commentsPerPost + 1, 'What comment ' || n || ' says.',
  TIMESTAMPTZ '2026-01-01 00:00:00Z' + n * INTERVAL '1 second'
FROM generate_series(1, :authors * :postsPerAuthor * :commentsPerPost) AS n;
