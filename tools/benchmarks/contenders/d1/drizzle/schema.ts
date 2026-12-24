// The benchmarks' tables and their relations, as Drizzle declares them.
import { relations } from "drizzle-orm";
import { customType, integer, sqliteTable, text } from "drizzle-orm/sqlite-core";

/**
 * A Date kept as ISO text, as the other contenders keep it. Drizzle's own date modes keep a number,
 * so this is a custom type, from https://orm.drizzle.team/docs/custom-types.
 */
const isoDate = customType<{ data: Date; driverData: string }>({
  dataType: () => "datetime",
  toDriver: (date) => date.toISOString(),
  fromDriver: (text) => new Date(text),
});

const createdAt = () => isoDate("created_at").notNull();

export const authors = sqliteTable("authors", {
  id: integer().primaryKey(),
  name: text().notNull(),
  email: text().notNull().unique(),
  createdAt: createdAt(),
});

export const posts = sqliteTable("posts", {
  id: integer().primaryKey(),
  authorId: integer("author_id")
    .notNull()
    .references(() => authors.id),
  title: text().notNull(),
  body: text().notNull(),
  published: integer({ mode: "boolean" }).notNull(),
  createdAt: createdAt(),
});

export const comments = sqliteTable("comments", {
  id: integer().primaryKey(),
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
