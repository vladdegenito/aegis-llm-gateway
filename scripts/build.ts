// Builds the Worker bundle with esbuild. The dashboard HTML is inlined via the
// `.html -> text` loader, so Terraform can ship a single self-contained worker.js.
import { build } from "esbuild";
import { mkdir } from "node:fs/promises";

await mkdir("dist", { recursive: true });

const result = await build({
  entryPoints: ["src/index.ts"],
  bundle: true,
  format: "esm",
  target: "es2022",
  outfile: "dist/worker.js",
  loader: { ".html": "text" },
  // Cloudflare provides these globals; do not polyfill.
  external: ["cloudflare:workers"],
  minify: false,
  sourcemap: false,
  metafile: true,
  logLevel: "info",
});

const bytes = Object.values(result.metafile.outputs).reduce((a, o) => a + o.bytes, 0);
console.log(`✓ built dist/worker.js (${(bytes / 1024).toFixed(1)} KB)`);
