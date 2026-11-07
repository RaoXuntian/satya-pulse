import { createHash } from "node:crypto";
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";

export function fingerprintFiles(root, files) {
  const hash = createHash("sha256");
  for (const file of [...new Set(files)].sort()) {
    const absolute = path.join(root, file);
    const contents = existsSync(absolute) ? readFileSync(absolute) : null;
    hash.update(`${JSON.stringify([file, contents?.byteLength ?? null])}\0`);
    if (contents !== null) hash.update(contents);
    hash.update("\0");
  }
  return hash.digest("hex");
}
