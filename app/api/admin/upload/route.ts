import { NextResponse } from "next/server";
import { randomUUID } from "crypto";
import { isAdminRequest } from "@/lib/require-admin";
import { BLOG_IMAGES_BUCKET, getSupabaseAdmin } from "@/lib/supabase";

export const runtime = "nodejs";

const MAX_BYTES = 5 * 1024 * 1024; // 5 MB

/** Detects the real image type from the file's first bytes (not its name). */
function sniffImage(buf: Buffer): { ext: string; mime: string } | null {
  if (buf.length < 12) return null;
  if (buf[0] === 0xff && buf[1] === 0xd8 && buf[2] === 0xff) {
    return { ext: "jpg", mime: "image/jpeg" };
  }
  if (buf.subarray(0, 8).equals(Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]))) {
    return { ext: "png", mime: "image/png" };
  }
  if (buf.subarray(0, 4).toString("ascii") === "GIF8") {
    return { ext: "gif", mime: "image/gif" };
  }
  if (buf.subarray(0, 4).toString("ascii") === "RIFF" && buf.subarray(8, 12).toString("ascii") === "WEBP") {
    return { ext: "webp", mime: "image/webp" };
  }
  return null;
}

export async function POST(req: Request) {
  if (!(await isAdminRequest())) {
    return NextResponse.json({ error: "Unauthorized" }, { status: 401 });
  }

  const form = await req.formData().catch(() => null);
  const file = form?.get("file");
  if (!file || typeof file === "string") {
    return NextResponse.json({ error: "Choose an image to upload." }, { status: 400 });
  }
  if (file.size > MAX_BYTES) {
    return NextResponse.json(
      { error: "Image is larger than 5 MB. Compress it and try again." },
      { status: 413 }
    );
  }

  const buffer = Buffer.from(await file.arrayBuffer());
  const type = sniffImage(buffer);
  if (!type) {
    return NextResponse.json(
      { error: "Only JPG, PNG, WebP or GIF images are allowed." },
      { status: 415 }
    );
  }

  const name = `${Date.now()}-${randomUUID().slice(0, 8)}.${type.ext}`;
  const supabase = getSupabaseAdmin();

  let { error } = await supabase.storage.from(BLOG_IMAGES_BUCKET).upload(name, buffer, {
    contentType: type.mime,
    cacheControl: "31536000",
    upsert: false,
  });

  // Auto-create the public bucket on first upload if it wasn't created yet
  if (error && /bucket.*not found/i.test(error.message)) {
    await supabase.storage.createBucket(BLOG_IMAGES_BUCKET, {
      public: true,
      fileSizeLimit: MAX_BYTES,
      allowedMimeTypes: ["image/jpeg", "image/png", "image/webp", "image/gif"],
    });
    const retry = await supabase.storage.from(BLOG_IMAGES_BUCKET).upload(name, buffer, {
      contentType: type.mime,
      cacheControl: "31536000",
      upsert: false,
    });
    error = retry.error;
  }

  if (error) {
    console.error("Supabase image upload error:", error);
    return NextResponse.json(
      { error: `Image upload failed: ${error.message}` },
      { status: 500 }
    );
  }

  const { data: publicUrlData } = supabase.storage.from(BLOG_IMAGES_BUCKET).getPublicUrl(name);

  return NextResponse.json({ url: publicUrlData.publicUrl }, { status: 201 });
}
