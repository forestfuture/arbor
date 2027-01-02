CREATE TABLE articles (
  id TEXT PRIMARY KEY NOT NULL,
  title TEXT NOT NULL
);
CREATE TABLE tags (
  id INTEGER PRIMARY KEY,
  name TEXT NOT NULL
);
CREATE TABLE taggings (
  article_id TEXT NOT NULL REFERENCES articles (id),
  tag_id INTEGER NOT NULL REFERENCES tags (id),
  PRIMARY KEY (article_id, tag_id)
);
CREATE INDEX index_taggings_on_tag_id ON taggings (tag_id);
CREATE TABLE orders (
  shop_id INTEGER NOT NULL,
  id INTEGER NOT NULL,
  status TEXT NOT NULL DEFAULT 'open',
  PRIMARY KEY (shop_id, id)
);
