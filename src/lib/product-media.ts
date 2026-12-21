// Product photo / video uploads, sent straight from the admin's browser to
// Supabase Storage. Going through a server action would hit Next.js' request
// size limits (1MB for server actions, 10MB through the proxy) — phone photos
// and videos are bigger. Storage RLS only lets admins write these buckets.
import { createClient } from "@/lib/supabase/client";
import { detectImage, detectVideo } from "@/lib/file-signature";

export const MAX_IMAGE_BYTES = 10 * 1024 * 1024;
/** Supabase's per-file upload limit on the free plan. */
export const MAX_VIDEO_BYTES = 50 * 1024 * 1024;

export type MediaError = "notImage" | "heic" | "imageTooLarge" | "notVideo" | "videoTooLarge" | "failed";
export type MediaResult = { url: string } | { error: MediaError; detail?: string };

/** iPhone photos (HEIC/HEIF): browsers can't display them, so they're refused with a clear message. */
async function isHeic(file: Blob) {
  const b = new Uint8Array(await file.slice(4, 12).arrayBuffer());
  const tag = String.fromCharCode(...b);
  return tag.startsWith("ftyp") && ["heic", "heix", "hevc", "heim", "heis", "mif1", "msf1"].includes(tag.slice(4));
}

async function upload(bucket: "product-images" | "product-videos", file: Blob, ext: string, contentType: string): Promise<MediaResult> {
  const supabase = createClient();
  const path = `products/${Date.now()}-${Math.random().toString(36).slice(2, 10)}.${ext}`;
  // Each upload gets a new random name and is never overwritten: browsers and
  // Supabase's CDN can keep it for a year instead of re-downloading it hourly.
  const { error } = await supabase.storage.from(bucket).upload(path, file, { cacheControl: "31536000", upsert: false, contentType });
  if (error) return { error: "failed", detail: error.message };
  return { url: supabase.storage.from(bucket).getPublicUrl(path).data.publicUrl };
}

/** Longest side kept for product photos: sharp on any screen the shop uses. */
const PHOTO_MAX_SIDE = 1600;
/** Photos under this size and PHOTO_MAX_SIDE are uploaded as they are. */
const PHOTO_KEEP_BYTES = 400 * 1024;

/**
 * Big JPEG/WebP photos (phone cameras: 3–5 MB, 4000 px) are resized and
 * re-saved at JPEG quality 85 before upload, usually 150–300 KB: less storage,
 * faster product pages and faster photo indexing. PNG and GIF keep
 * transparency / animation, so they're never touched. If anything fails, or
 * the result isn't smaller, the original is uploaded.
 */
export async function compressPhoto(file: File): Promise<Blob | null> {
  try {
    const bitmap = await createImageBitmap(file, { imageOrientation: "from-image" });
    const longest = Math.max(bitmap.width, bitmap.height);
    if (longest <= PHOTO_MAX_SIDE && file.size <= PHOTO_KEEP_BYTES) {
      bitmap.close();
      return null;
    }
    const scale = Math.min(1, PHOTO_MAX_SIDE / longest);
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(bitmap.width * scale);
    canvas.height = Math.round(bitmap.height * scale);
    canvas.getContext("2d")!.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    bitmap.close();
    const blob = await new Promise<Blob | null>((r) => canvas.toBlob(r, "image/jpeg", 0.85));
    return blob && blob.size < file.size ? blob : null;
  } catch {
    return null;
  }
}

export async function uploadProductImage(file: File): Promise<MediaResult> {
  if (file.size > MAX_IMAGE_BYTES) return { error: "imageTooLarge" };
  const image = await detectImage(file);
  if (!image) return { error: (await isHeic(file)) ? "heic" : "notImage" };
  if (image.ext === "jpg" || image.ext === "webp") {
    const smaller = await compressPhoto(file);
    if (smaller) return upload("product-images", smaller, "jpg", "image/jpeg");
  }
  return upload("product-images", file, image.ext, image.mime);
}

export async function uploadProductVideoFile(file: File): Promise<MediaResult> {
  if (file.size > MAX_VIDEO_BYTES) return { error: "videoTooLarge" };
  const video = await detectVideo(file);
  if (!video) return { error: "notVideo" };
  return upload("product-videos", file, video.ext, video.mime);
}
