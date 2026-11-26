// Server-only Supabase storage layer for blog posts.
// Every page, API route and dashboard view goes through these functions.
import { getSupabaseAdmin, getSupabasePublic } from "@/lib/supabase";
import type { BlogPost, BlogPostInput, PostStatus } from "@/types";

const TABLE = "blog_posts";

export class BlogError extends Error {
  code: "SLUG_TAKEN" | "NOT_FOUND";
  constructor(code: "SLUG_TAKEN" | "NOT_FOUND", message: string) {
    super(message);
    this.code = code;
  }
}

interface BlogPostRow {
  id: string;
  slug: string;
  title: string;
  excerpt: string;
  content: string;
  cover_image: string | null;
  category: string;
  tags: string[] | null;
  author: string;
  status: PostStatus;
  featured: boolean;
  published_at: string;
  created_at: string;
  updated_at: string;
  seo_title: string | null;
  seo_description: string | null;
}

function rowToPost(row: BlogPostRow): BlogPost {
  return {
    id: row.id,
    slug: row.slug,
    title: row.title,
    excerpt: row.excerpt,
    content: row.content,
    coverImage: row.cover_image ?? undefined,
    category: row.category,
    tags: Array.isArray(row.tags) ? row.tags : [],
    author: row.author,
    status: row.status,
    featured: Boolean(row.featured),
    publishedAt: row.published_at,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
    seoTitle: row.seo_title ?? undefined,
    seoDescription: row.seo_description ?? undefined,
  };
}

function toInsertRow(input: BlogPostInput) {
  return {
    slug: input.slug,
    title: input.title,
    excerpt: input.excerpt,
    content: input.content,
    cover_image: input.coverImage ?? null,
    category: input.category,
    tags: input.tags ?? [],
    author: input.author,
    status: input.status,
    featured: input.featured,
    published_at: input.publishedAt,
    seo_title: input.seoTitle ?? null,
    seo_description: input.seoDescription ?? null,
  };
}

function toUpdateRow(changes: Partial<BlogPostInput>): Record<string, unknown> {
  const row: Record<string, unknown> = {
    updated_at: new Date().toISOString(),
  };

  if (changes.slug !== undefined) row.slug = changes.slug;
  if (changes.title !== undefined) row.title = changes.title;
  if (changes.excerpt !== undefined) row.excerpt = changes.excerpt;
  if (changes.content !== undefined) row.content = changes.content;
  if ("coverImage" in changes) row.cover_image = changes.coverImage ?? null;
  if (changes.category !== undefined) row.category = changes.category;
  if (changes.tags !== undefined) row.tags = changes.tags;
  if (changes.author !== undefined) row.author = changes.author;
  if (changes.status !== undefined) row.status = changes.status;
  if (changes.featured !== undefined) row.featured = changes.featured;
  if (changes.publishedAt !== undefined) row.published_at = changes.publishedAt;
  if ("seoTitle" in changes) row.seo_title = changes.seoTitle ?? null;
  if ("seoDescription" in changes) row.seo_description = changes.seoDescription ?? null;

  return row;
}

/** Every post, drafts included (dashboard). */
export async function getAllPosts(): Promise<BlogPost[]> {
  const supabase = getSupabaseAdmin();
  const { data, error } = await supabase
    .from(TABLE)
    .select("*")
    .order("published_at", { ascending: false });

  if (error) throw new Error(`Failed to fetch posts: ${error.message}`);
  return ((data ?? []) as BlogPostRow[]).map(rowToPost);
}

/** Published posts only (public site). */
export async function getPublishedPosts(): Promise<BlogPost[]> {
  const supabase = getSupabasePublic();
  const { data, error } = await supabase
    .from(TABLE)
    .select("*")
    .eq("status", "published")
    .order("published_at", { ascending: false });

  if (error) throw new Error(`Failed to fetch published posts: ${error.message}`);
  return ((data ?? []) as BlogPostRow[]).map(rowToPost);
}

export async function getPostBySlug(slug: string, includeDrafts = false): Promise<BlogPost | null> {
  const supabase = includeDrafts ? getSupabaseAdmin() : getSupabasePublic();
  let query = supabase.from(TABLE).select("*").eq("slug", slug);
  if (!includeDrafts) query = query.eq("status", "published");

  const { data, error } = await query.maybeSingle();
  if (error) throw new Error(`Failed to fetch post by slug: ${error.message}`);
  return data ? rowToPost(data as BlogPostRow) : null;
}

export async function getPostById(id: string): Promise<BlogPost | null> {
  const supabase = getSupabaseAdmin();
  const { data, error } = await supabase.from(TABLE).select("*").eq("id", id).maybeSingle();
  if (error) {
    // Invalid UUID format should resolve as not found rather than throwing a 500
    if (error.code === "22P02") return null;
    throw new Error(`Failed to fetch post by id: ${error.message}`);
  }
  return data ? rowToPost(data as BlogPostRow) : null;
}

export async function getRelatedPosts(post: BlogPost, limit = 3): Promise<BlogPost[]> {
  const others = (await getPublishedPosts()).filter((p) => p.id !== post.id);
  const sameCategory = others.filter((p) => p.category === post.category);
  const rest = others.filter((p) => p.category !== post.category);
  return [...sameCategory, ...rest].slice(0, limit);
}

export async function getCategories(publishedOnly = true): Promise<{ name: string; count: number }[]> {
  const supabase = publishedOnly ? getSupabasePublic() : getSupabaseAdmin();
  let query = supabase.from(TABLE).select("category");
  if (publishedOnly) query = query.eq("status", "published");

  const { data, error } = await query;
  if (error) throw new Error(`Failed to fetch categories: ${error.message}`);

  const counts = new Map<string, number>();
  for (const row of (data ?? []) as { category: string }[]) {
    counts.set(row.category, (counts.get(row.category) ?? 0) + 1);
  }
  return Array.from(counts, ([name, count]) => ({ name, count })).sort((a, b) =>
    a.name.localeCompare(b.name)
  );
}

export async function createPost(input: BlogPostInput): Promise<BlogPost> {
  const supabase = getSupabaseAdmin();
  const { data, error } = await supabase
    .from(TABLE)
    .insert(toInsertRow(input))
    .select("*")
    .single();

  if (error) {
    if (error.code === "23505") {
      throw new BlogError("SLUG_TAKEN", "Another post already uses this slug.");
    }
    throw new Error(`Failed to create post: ${error.message}`);
  }

  return rowToPost(data as BlogPostRow);
}

export async function updatePost(id: string, changes: Partial<BlogPostInput>): Promise<BlogPost> {
  const supabase = getSupabaseAdmin();
  const { data, error } = await supabase
    .from(TABLE)
    .update(toUpdateRow(changes))
    .eq("id", id)
    .select("*")
    .maybeSingle();

  if (error) {
    if (error.code === "23505") {
      throw new BlogError("SLUG_TAKEN", "Another post already uses this slug.");
    }
    if (error.code === "22P02") {
      throw new BlogError("NOT_FOUND", "Post not found.");
    }
    throw new Error(`Failed to update post: ${error.message}`);
  }

  if (!data) throw new BlogError("NOT_FOUND", "Post not found.");
  return rowToPost(data as BlogPostRow);
}

export async function deletePost(id: string): Promise<void> {
  const supabase = getSupabaseAdmin();
  const { data, error } = await supabase
    .from(TABLE)
    .delete()
    .eq("id", id)
    .select("id");

  if (error) {
    if (error.code === "22P02") {
      throw new BlogError("NOT_FOUND", "Post not found.");
    }
    throw new Error(`Failed to delete post: ${error.message}`);
  }

  if (!data || data.length === 0) {
    throw new BlogError("NOT_FOUND", "Post not found.");
  }
}
