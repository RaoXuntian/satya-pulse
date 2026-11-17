import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { cpSync, copyFileSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";

if (process.platform !== "linux" || process.arch !== "x64" || Number(process.versions.node.split(".")[0]) !== 22) {
  throw new Error("Build this package in the pinned Linux x64 Node 22 builder, not on the production VM");
}
const revision = process.env.SOURCE_REVISION;
if (!/^[a-f0-9]{40}$/.test(revision ?? "")) throw new Error("SOURCE_REVISION must identify the reviewed source commit");
if (!existsSync(".next/BUILD_ID")) throw new Error("Production build missing");
const output = path.resolve(process.argv[2] ?? ".test-build/vm-artifacts");
mkdirSync(output, { recursive: true });
const archive = path.join(output, "satya-pulse-vm.tgz");
if (existsSync(archive)) throw new Error("Output already exists; choose a fresh artifact directory");
mkdirSync(".test-build", { recursive: true });
const staging = mkdtempSync(path.resolve(".test-build/vm-package-"));
const app = path.join(staging, "satya-pulse");
const caddyVersion = "2.11.9";
const caddyDigest = "0e85544340290a16ce4bfb76fe7d65e9de1bf3a6e67f5ccfff30b30d27ea4c73e078077b7bf3e58ae60b6b12e44327705287059c775bca5782e8ee85ea7edd75";
try {
  mkdirSync(app);
  for (const name of ["package.json", "package-lock.json", "next.config.mjs"]) copyFileSync(name, path.join(app, name));
  cpSync(".next", path.join(app, ".next"), {
    recursive: true, filter: source => path.resolve(source) !== path.resolve(".next/cache"),
  });
  if (existsSync("public")) cpSync("public", path.join(app, "public"), { recursive: true });
  cpSync("db/migrations", path.join(app, "db/migrations"), { recursive: true });
  mkdirSync(path.join(app, "scripts"));
  for (const name of ["remote-server.mjs", "migrate.mjs", "hash-admin-password", "hash-admin-password.mjs"]) copyFileSync(`scripts/${name}`, path.join(app, "scripts", name));
  mkdirSync(path.join(app, "docs"));
  copyFileSync("docs/live-settings.example.json", path.join(app, "docs/live-settings.example.json"));
  execFileSync("npm", ["ci", "--omit=dev", "--ignore-scripts", "--no-audit", "--no-fund", "--prefix", app], { stdio: "inherit" });
  mkdirSync(path.join(app, "runtime"));
  copyFileSync(process.execPath, path.join(app, "runtime/node"));
  copyFileSync(path.join(path.dirname(path.dirname(process.execPath)), "LICENSE"), path.join(app, "runtime/LICENSE.node"));

  const response = await fetch(`https://github.com/caddyserver/caddy/releases/download/v${caddyVersion}/caddy_${caddyVersion}_linux_amd64.tar.gz`);
  if (!response.ok) throw new Error("Could not retrieve pinned Caddy release");
  const bytes = Buffer.from(await response.arrayBuffer());
  if (createHash("sha512").update(bytes).digest("hex") !== caddyDigest) throw new Error("Caddy checksum mismatch");
  const caddyArchive = path.join(staging, "caddy.tgz");
  writeFileSync(caddyArchive, bytes);
  const names = execFileSync("tar", ["-tzf", caddyArchive], { encoding: "utf8" }).trim().split("\n");
  if (names.some(name => !["caddy", "LICENSE", "README.md"].includes(name))) throw new Error("Unexpected Caddy archive contents");
  const proxy = path.join(app, "proxy");
  mkdirSync(proxy);
  execFileSync("tar", ["-xzf", caddyArchive, "-C", proxy], { stdio: "inherit" });
  writeFileSync(path.join(app, "release.json"), JSON.stringify({
    sourceRevision: revision, nodeVersion: process.version, caddyVersion, platform: "linux", arch: "x64",
    buildId: readFileSync(".next/BUILD_ID", "utf8").trim(), builtAt: new Date().toISOString(),
  }, null, 2) + "\n");
  execFileSync("tar", ["--owner=0", "--group=0", "-czf", archive, "-C", staging, "satya-pulse"], { stdio: "inherit" });
  writeFileSync(`${archive}.sha256`, `${createHash("sha256").update(readFileSync(archive)).digest("hex")}  satya-pulse-vm.tgz\n`);
  copyFileSync("deploy/vm/install.py", path.join(output, "install-vm.py"));
  console.log(`Created private deployment artifact for ${revision}; no environment files or credentials were included.`);
} finally {
  rmSync(staging, { recursive: true, force: true });
}
