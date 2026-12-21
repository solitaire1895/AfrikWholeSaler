"use client";

// ========================================================
// Camera search, in the browser. Apple's MobileCLIP-S0 in fp16 (≈23 MB; the 8-bit
// version was too inaccurate), downloaded once from our own site then cached by
// the browser, turns a photo into 512 numbers; the
// server only compares those numbers with the catalogue (pgvector), so the
// shop's server never runs the model.
// Shop photos are indexed the same way, in the admin's browser.
// ========================================================

export const MODEL_ID = "Xenova/mobileclip_s0";
/** Stored with each product's embedding: a new model re-indexes every photo. */
export const MODEL_TAG = "mobileclip_s0_fp16";

type Embedder = (image: Blob) => Promise<number[]>;
let loading: Promise<Embedder> | null = null;

export function loadEmbedder(): Promise<Embedder> {
  loading ??= (async () => {
    const { AutoProcessor, CLIPVisionModelWithProjection, RawImage, env } = await import("@huggingface/transformers");
    // Served by our own site (public/models/…): Hugging Face's servers are
    // slow or unreachable from some networks, which left indexing empty.
    env.allowRemoteModels = false;
    env.allowLocalModels = true;
    env.localModelPath = "/models/";
    // The engine too (public/ort/, copied at build time): by default it comes
    // from cdn.jsdelivr.net, and its 27 MB "asyncify" build. The plain 14 MB
    // build is all the CPU (wasm) device needs.
    const wasm = (env.backends.onnx as { wasm?: { wasmPaths?: unknown } } | undefined)?.wasm;
    if (wasm) wasm.wasmPaths = { mjs: "/ort/ort-wasm-simd-threaded.mjs", wasm: "/ort/ort-wasm-simd-threaded.wasm" };
    const [processor, model] = await Promise.all([
      AutoProcessor.from_pretrained(MODEL_ID),
      CLIPVisionModelWithProjection.from_pretrained(MODEL_ID, { dtype: "fp16" }),
    ]);
    return async (image: Blob) => {
      const raw = await RawImage.fromBlob(image);
      const { image_embeds } = await model(await processor(raw));
      const v = Array.from(image_embeds.data as Float32Array);
      const norm = Math.hypot(...v) || 1;
      return v.map((x) => Number((x / norm).toFixed(6)));
    };
  })().catch((err) => {
    loading = null; // retry next time
    throw err;
  });
  return loading;
}

/** CLIP reads 224 px images: a bigger photo only costs decoding time. */
const MAX_SIDE = 384;

/**
 * Shrinks a photo to MAX_SIDE (a 4 MB phone photo becomes ~25 KB).
 * Shop photos and search photos go through the same step, so both sides
 * of a comparison are prepared alike.
 */
export async function shrinkImage(image: Blob): Promise<Blob> {
  try {
    const bitmap = await createImageBitmap(image, { imageOrientation: "from-image" });
    const scale = Math.min(1, MAX_SIDE / Math.max(bitmap.width, bitmap.height));
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(bitmap.width * scale);
    canvas.height = Math.round(bitmap.height * scale);
    const ctx = canvas.getContext("2d")!;
    ctx.fillStyle = "#fff"; // transparent PNGs: white, like on the shop's pages
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    bitmap.close();
    const blob = await new Promise<Blob | null>((r) => canvas.toBlob(r, "image/jpeg", 0.85));
    return blob ?? image;
  } catch {
    return image; // a format the browser can't decode here: let the model try
  }
}

export async function embedBlob(image: Blob) {
  const [embed, small] = await Promise.all([loadEmbedder(), shrinkImage(image)]);
  return embed(small);
}
