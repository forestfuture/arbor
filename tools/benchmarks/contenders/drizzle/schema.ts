// The benchmarks' tables and their relations, as Drizzle declares them.
import { relations } from "drizzle-orm";
import { boolean, integer, pgTable, text, timestamp } from "drizzle-orm/pg-core";

const createdAt = () => timestamp("created_at", { withTimezone: true, precision: 3 }).notNull();

export const authors = pgTable("authors", {
  id: integer().primaryKey().generatedByDefaultAsIdentity(),
  name: text().notNull(),
  email: text().notNull().unique(),
  createdAt: createdAt(),
});

export const posts = pgTable("posts", {
  id: integer().primaryKey().generatedByDefaultAsIdentity(),
  authorId: integer("author_id")
    .notNull()
    .references(() => authors.id),
  title: text().notNull(),
  body: text().notNull(),
  published: boolean().notNull(),
  createdAt: createdAt(),
});

export const comments = pgTable("comments", {
  id: integer().primaryKey().generatedByDefaultAsIdentity(),
  postId: integer("post_id")
    .notNull()
    .references(() => posts.id),
  body: text().notNull(),
  createdAt: createdAt(),
});

export const authorsRelations = relations(authors, ({ many }) => ({ posts: many(posts) }));

export const postsRelations = relations(posts, ({ one, many }) => ({
  author: one(authors, { fields: [posts.authorId], references: [authors.id] }),
  comments: many(comments),
}));

export const commentsRelations = relations(comments, ({ one }) => ({
  post: one(posts, { fields: [comments.postId], references: [posts.id] }),
}));
