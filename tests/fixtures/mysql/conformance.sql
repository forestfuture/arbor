-- Tables only the conformance suite's tests use (../sqlite/conformance.sql), in MySQL's types, applied after the fixture schema.
CREATE TABLE stamps (id BIGINT AUTO_INCREMENT PRIMARY KEY, name VARCHAR(255), seconds BIGINT, milliseconds BIGINT);
CREATE TABLE entries (id BIGINT AUTO_INCREMENT PRIMARY KEY, title VARCHAR(255), created_at BIGINT NOT NULL, updated_at BIGINT NOT NULL);
-- TEXT, as an app may keep JSON: a cell that isn't JSON can then be stored, and must fail to load.
CREATE TABLE json_docs (id BIGINT AUTO_INCREMENT PRIMARY KEY, folder_id BIGINT, settings VARCHAR(255), secret VARCHAR(255));
CREATE TABLE json_folders (id BIGINT AUTO_INCREMENT PRIMARY KEY);
CREATE TABLE guarded_stamps (id BIGINT AUTO_INCREMENT PRIMARY KEY, seconds BIGINT, milliseconds BIGINT, mapped_at BIGINT, iso DATETIME(6));
-- meta is LONGTEXT, which keeps its text as written, as a raw query in its tests reads it: a JSON
-- column rewrites it (jsonb-text).
CREATE TABLE typed_posts (id BIGINT AUTO_INCREMENT PRIMARY KEY, title VARCHAR(255), published_at DATETIME(6), seconds BIGINT, milliseconds BIGINT, featured BOOLEAN, rating BIGINT, score DOUBLE, meta LONGTEXT, secret VARCHAR(255));
CREATE TABLE typed_samples (id BIGINT AUTO_INCREMENT PRIMARY KEY, label VARCHAR(255), enabled BOOLEAN, settings JSON, stamp DATETIME(6), secret VARCHAR(255));
-- An enum stored as text (status) and one stored as integers (priority), #340.
CREATE TABLE articles (id BIGINT AUTO_INCREMENT PRIMARY KEY, title VARCHAR(255), status VARCHAR(255), priority BIGINT);
-- Bytes (#20): a file's contents (data) and a hash to look one up by (digest).
CREATE TABLE attachments (id BIGINT AUTO_INCREMENT PRIMARY KEY, name VARCHAR(255), data LONGBLOB, digest LONGBLOB);
-- Custom types (#20): a price kept as integer cents, and a list of sizes kept as text.
CREATE TABLE listings (id BIGINT AUTO_INCREMENT PRIMARY KEY, title VARCHAR(255), price BIGINT, sizes VARCHAR(255));
-- Dates, decimals and times (#391): an amount, the day it's booked on, and when it starts.
CREATE TABLE ledger_lines (id BIGINT AUTO_INCREMENT PRIMARY KEY, label VARCHAR(255), amount DECIMAL(65, 30), booked_on DATE, starts_at TIME(6), price DECIMAL(10, 2));
-- Calculations (#344): a column named like the alias a calculation selects its values as.
CREATE TABLE readings (id BIGINT AUTO_INCREMENT PRIMARY KEY, value BIGINT, price BIGINT);
-- Associations through another (#59): users' projects through their assignments.
CREATE TABLE projects (id BIGINT AUTO_INCREMENT PRIMARY KEY, name VARCHAR(255) NOT NULL, archived BIGINT NOT NULL DEFAULT 0);
CREATE TABLE assignments (id BIGINT AUTO_INCREMENT PRIMARY KEY, user_id BIGINT, project_id BIGINT, role VARCHAR(255), FOREIGN KEY (user_id) REFERENCES users (id), FOREIGN KEY (project_id) REFERENCES projects (id));
-- Polymorphic associations (#60): a remark on a post or a photo, by its type and id.
CREATE TABLE photos (id BIGINT AUTO_INCREMENT PRIMARY KEY, title VARCHAR(255));
CREATE TABLE remarks (id BIGINT AUTO_INCREMENT PRIMARY KEY, body VARCHAR(255), commentable_type VARCHAR(255), commentable_id BIGINT, user_id BIGINT);
-- Upserts through a hasMany on another unique index (#451): a slug unique everywhere, a label per user.
CREATE TABLE badges (id BIGINT AUTO_INCREMENT PRIMARY KEY, user_id BIGINT, slug VARCHAR(255) UNIQUE, label VARCHAR(255), UNIQUE (user_id, label), FOREIGN KEY (user_id) REFERENCES users (id));
-- Counter caches (#61): each topic keeps a count of its replies.
CREATE TABLE topics (id BIGINT AUTO_INCREMENT PRIMARY KEY, title VARCHAR(255), number BIGINT, replies_count BIGINT DEFAULT 0, reply_tally BIGINT, reactions_count BIGINT, updated_at DATETIME(6), seen_at DATETIME(6));
CREATE TABLE replies (id BIGINT AUTO_INCREMENT PRIMARY KEY, topic_id BIGINT, body VARCHAR(255) NOT NULL, FOREIGN KEY (topic_id) REFERENCES topics (id));
-- A reaction to a topic or a picture, counted on whichever it's on.
CREATE TABLE pictures (id BIGINT AUTO_INCREMENT PRIMARY KEY, reactions_count BIGINT DEFAULT 0);
CREATE TABLE reactions (id BIGINT AUTO_INCREMENT PRIMARY KEY, reactable_type VARCHAR(255), reactable_id BIGINT);
-- Cards pinned to boards, each board counting its pins.
CREATE TABLE boards (id BIGINT AUTO_INCREMENT PRIMARY KEY, pins_count BIGINT DEFAULT 0);
CREATE TABLE cards (id BIGINT AUTO_INCREMENT PRIMARY KEY);
CREATE TABLE pins (id BIGINT AUTO_INCREMENT PRIMARY KEY, board_id BIGINT, card_id BIGINT, FOREIGN KEY (board_id) REFERENCES boards (id), FOREIGN KEY (card_id) REFERENCES cards (id));
-- A belongsTo's touch (#353): forums' discussions and discussions' messages, each touching its parent.
CREATE TABLE forums (id BIGINT AUTO_INCREMENT PRIMARY KEY, title VARCHAR(255), updated_at DATETIME(6), last_activity_at DATETIME(6));
CREATE TABLE discussions (id BIGINT AUTO_INCREMENT PRIMARY KEY, forum_id BIGINT, title VARCHAR(255), archived BIGINT DEFAULT 0, messages_count BIGINT DEFAULT 0, updated_at DATETIME(6), last_message_at DATETIME(6));
CREATE TABLE messages (id BIGINT AUTO_INCREMENT PRIMARY KEY, discussion_id BIGINT, body VARCHAR(255), updated_at DATETIME(6));
CREATE TABLE stickers (id BIGINT AUTO_INCREMENT PRIMARY KEY, stickable_type VARCHAR(255), stickable_id BIGINT, updated_at DATETIME(6));
-- Secure passwords and tokens (#355): a digest for each password, and tokens to sign in and invite with.
CREATE TABLE members (id BIGINT AUTO_INCREMENT PRIMARY KEY, email VARCHAR(255), password_digest VARCHAR(255), recovery_password_digest VARCHAR(255), auth_token VARCHAR(255), invite_code VARCHAR(255), updated_at DATETIME(6));
-- Optimistic locking (#357): notebooks and their pages lock, and a draft's lock_version may be NULL.
CREATE TABLE notebooks (id BIGINT AUTO_INCREMENT PRIMARY KEY, title VARCHAR(255), pages_count BIGINT DEFAULT 0, lock_version BIGINT NOT NULL DEFAULT 0, updated_at DATETIME(6));
CREATE TABLE pages (id BIGINT AUTO_INCREMENT PRIMARY KEY, notebook_id BIGINT, body VARCHAR(255), lock_version BIGINT NOT NULL DEFAULT 0, updated_at DATETIME(6), FOREIGN KEY (notebook_id) REFERENCES notebooks (id));
CREATE TABLE drafts (id BIGINT AUTO_INCREMENT PRIMARY KEY, body VARCHAR(255), lock_version BIGINT);
-- Read-only records and attributes (#358): shelves hold volumes, whose slug is set only on create.
CREATE TABLE shelves (id BIGINT AUTO_INCREMENT PRIMARY KEY, name VARCHAR(255), volumes_count BIGINT DEFAULT 0, is_featured BOOLEAN DEFAULT FALSE, opened_at DATETIME(6), updated_at DATETIME(6));
CREATE TABLE volumes (id BIGINT AUTO_INCREMENT PRIMARY KEY, shelf_id BIGINT, title VARCHAR(255), slug VARCHAR(255), code VARCHAR(255) UNIQUE, details VARCHAR(255), shelved_at DATETIME(6), updated_at DATETIME(6), FOREIGN KEY (shelf_id) REFERENCES shelves (id));
-- Keys a record holds as an object (#591): a course's tag (JSON), start (a Date) and digest (bytes), each a key its lessons point at.
CREATE TABLE courses (id BIGINT AUTO_INCREMENT PRIMARY KEY, tag JSON, starts_at DATETIME(6), digest LONGBLOB);
CREATE TABLE lessons (id BIGINT AUTO_INCREMENT PRIMARY KEY, course_tag JSON, course_starts_at DATETIME(6), course_digest LONGBLOB);
-- Encrypted attributes (#651): an email found by its value, an SSN never queried, and an address kept as JSON text.
CREATE TABLE contacts (id BIGINT AUTO_INCREMENT PRIMARY KEY, name VARCHAR(255), email VARCHAR(510) UNIQUE, ssn VARCHAR(510), address TEXT, updated_at DATETIME(6));
