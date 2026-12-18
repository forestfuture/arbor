import { hasMany } from "@forestfuture/arbor";
import { ApplicationRecord } from "./application-record";
import { Post } from "./post";

export class User extends ApplicationRecord {
  posts = hasMany(Post, { dependent: "destroy" }); // posts.user_id points here

  static active = this.scope((q) => q.where({ isActive: true }));

  static {
    // Lowercased before it's validated, so uniqueness compares the email as it's stored.
    this.beforeValidation((user) => {
      user.email = user.email?.toLowerCase();
    });
    this.validates("email", { presence: true, uniqueness: true });
  }
}
