import { copyFileSync, existsSync, mkdirSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const sourceDir = path.join(root, "node_modules", "sql.js", "dist");
const targetDir = path.join(root, "public", "wasm");

mkdirSync(targetDir, { recursive: true });

for (const file of ["sql-wasm-browser.wasm", "sql-wasm.wasm"]) {
  const src = path.join(sourceDir, file);
  if (!existsSync(src)) {
    throw new Error(`Missing sql.js asset: ${src}. Run npm install first.`);
  }
  copyFileSync(src, path.join(targetDir, file));
}

console.log("Prepared sql.js browser WASM assets in public/wasm/");
