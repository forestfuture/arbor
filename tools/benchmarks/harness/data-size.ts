// How many rows a run seeds, which its operations' inputs are drawn from.

export interface DataSize {
  authors: number;
  postsPerAuthor: number;
  commentsPerPost: number;
}

/** The seed's SQL with each `:name` replaced by its number. */
export function withSizes(seed: string, size: DataSize): string {
  return seed.replaceAll(/:(authors|postsPerAuthor|commentsPerPost)\b/g, (_, name) =>
    String(size[name as keyof DataSize]),
  );
}
