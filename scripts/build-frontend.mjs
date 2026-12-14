import { build } from "esbuild";
import { cp, mkdir, readdir, rm } from "node:fs/promises";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

// Cargo gives each build its own output directory. Discard stale hashed
// chunks so that Tauri only embeds modules from this build.
const src = fileURLToPath(new URL("../src/", import.meta.url));
const outdir = resolve(process.env.OUT_DIR, "frontend");
if (resolve(process.argv[2]) !== outdir) throw new Error("Expected Cargo frontend output directory");
await rm(outdir, { recursive: true, force: true });
await mkdir(outdir, { recursive: true });

const files = await readdir(src, { withFileTypes: true });
for (const file of files) {
  if (file.name.endsWith(".html") || ["assets", "locales"].includes(file.name)) {
    await cp(join(src, file.name), join(outdir, file.name), { recursive: true });
  }
}

// Keep the app, OSD and updater independent. In particular, loading the OSD
// must not initialize the main app or the optional performance recorder.
await build({
  absWorkingDir: src,
  entryPoints: [
    "main.js", "osd_entry.js", "update_entry.js",
    "styles.css", "osd.css", "update_notification.css",
    "styles/base/theme-tokens.css", "styles/release-card.css",
  ],
  outbase: src,
  outdir,
  bundle: true,
  splitting: true,
  format: "esm",
  target: "es2022",
  minify: true,
});
