// Copies onnxruntime-web's WebAssembly engine into public/ort/ before each
// build, so camera search loads it from our own site (like the model in
// public/models/) instead of cdn.jsdelivr.net, which some networks block.
// Copied from node_modules so it always matches the installed version.
import { copyFileSync, mkdirSync } from "node:fs";
import { createRequire } from "node:module";
import { basename, dirname, join } from "node:path";

// The copy transformers.js itself loads (resolved from its own folder).
const fromTransformers = createRequire(createRequire(import.meta.url).resolve("@huggingface/transformers"));
let dist = dirname(fromTransformers.resolve("onnxruntime-web"));
while (basename(dist) !== "dist") {
  if (dirname(dist) === dist) throw new Error("onnxruntime-web dist folder not found");
  dist = dirname(dist);
}
mkdirSync("public/ort", { recursive: true });
for (const file of ["ort-wasm-simd-threaded.mjs", "ort-wasm-simd-threaded.wasm"]) {
  copyFileSync(join(dist, file), join("public/ort", file));
}
console.log("onnxruntime-web engine copied to public/ort/");
