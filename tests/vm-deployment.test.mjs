import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash, randomUUID } from "node:crypto";
import { mkdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import test, { after } from "node:test";

const directory = path.resolve(".test-build", `vm-config-${randomUUID()}`);
mkdirSync(directory, { recursive: true });
after(() => rmSync(directory, { recursive: true, force: true }));
function python(code, args = []) {
  return execFileSync("python3", ["-B", "-c", `import importlib.util
spec=importlib.util.spec_from_file_location("installer","deploy/vm/install.py")
m=importlib.util.module_from_spec(spec)
spec.loader.exec_module(m)
${code}`, ...args], { encoding: "utf8", stdio: ["ignore", "pipe", "pipe"] });
}

test("VM configuration preserves Xray, binds the application to loopback and keeps secrets private", () => {
  const config = JSON.parse(python(`import json
print(json.dumps({"proxy":m.proxy_config("8.8.8.8",8443),"web":m.web_unit(),"proxy_unit":m.proxy_unit(),"env":m.environment_text("https://8.8.8.8:8443","synthetic-password")}))`));
  assert.match(config.proxy, /https:\/\/8\.8\.8\.8:8443/);
  assert.match(config.proxy, /profile shortlived/);
  assert.match(config.proxy, /disable_tlsalpn_challenge/);
  assert.match(config.proxy, /reverse_proxy 127\.0\.0\.1:3000/);
  assert.match(config.proxy, /header_up X-Real-IP \{remote_host\}/);
  assert.match(config.proxy, /request>headers>Authorization delete/);
  assert.doesNotMatch(config.proxy, /:443\b/);
  assert.match(config.env, /SATYA_PULSE_BIND_ADDRESS=127\.0\.0\.1/);
  assert.match(config.env, /SATYA_PULSE_X_SEND_ENABLED=false/);
  assert.match(config.env, /^SATYA_PULSE_ADMIN_PASSWORD_HASH=$/m);
  assert.match(config.env, /^SATYA_PULSE_AUTH_SECRET=[A-Za-z0-9_-]{43}$/m);
  assert.match(config.env, /SATYA_PULSE_TRUST_PROXY_IP=true/);
  assert.doesNotMatch(config.env, /SATYA_PULSE_ADMIN_TOKEN|X_OAUTH_/);
  assert.match(config.web, /User=satya-pulse/);
  assert.match(config.web, /MemoryMax=768M/);
  assert.match(config.proxy_unit, /\/etc\/satya-pulse-proxy\/Caddyfile/);
  assert.doesNotMatch(config.web, /\/root\/\.nvm/);
  const source = readFileSync("deploy/vm/install.py", "utf8");
  assert.doesNotMatch(source, /(?:systemctl.*(?:stop|disable).*xray|iptables|ufw)/);
});

test("VM upgrades remove legacy auth keys without rotating configured secrets or passwords", () => {
  const result = JSON.parse(python(`import json
old=m.MARKER+"DATABASE_URL=synthetic-db\\nSATYA_PULSE_ADMIN_TOKEN=synthetic-retired-token\\nX_OAUTH_CLIENT_ID=synthetic-client\\nX_OAUTH_CLIENT_SECRET=synthetic-retired-secret\\nSATYA_PULSE_AUTH_SECRET=synthetic-stable-secret\\n"
migrated=m.migrate_admin_environment(old)
configured=migrated.replace("SATYA_PULSE_ADMIN_PASSWORD_HASH=\\n", "SATYA_PULSE_ADMIN_PASSWORD_HASH=synthetic-configured-hash\\n")
print(json.dumps({"migrated":migrated,"configured":m.migrate_admin_environment(configured),"repeat":m.migrate_admin_environment(migrated)}))`));
  assert.doesNotMatch(result.migrated, /SATYA_PULSE_ADMIN_TOKEN|X_OAUTH_|synthetic-retired/);
  assert.match(result.migrated, /SATYA_PULSE_AUTH_SECRET=synthetic-stable-secret/);
  assert.match(result.migrated, /DATABASE_URL=synthetic-db/);
  assert.match(result.migrated, /^SATYA_PULSE_ADMIN_PASSWORD_HASH=$/m);
  assert.match(result.configured, /SATYA_PULSE_ADMIN_PASSWORD_HASH=synthetic-configured-hash/);
  assert.equal(result.repeat, result.migrated);
  assert.doesNotMatch(readFileSync("deploy/vm/install.py", "utf8"), /def sync_unit|satya-pulse-sync|scripts\/remote-sync\.mjs/);
});

test("retired command-line sync is not exposed by npm, packaged, or provisioned as a service", () => {
  const packageJson = JSON.parse(readFileSync("package.json", "utf8"));
  assert.equal(packageJson.scripts["sync:remote"], undefined);
  assert.doesNotMatch(readFileSync("scripts/package-vm.mjs", "utf8"), /remote-sync/);
  assert.doesNotMatch(readFileSync("deploy/vm/install.py", "utf8"), /satya-pulse-sync|remote-sync/);
});

test("VM installer rejects private/non-IP targets, conflicting ports and bad artifact checksums", () => {
  python(`for value in ["127.0.0.1","10.0.0.1","example.com","::1"]:
    try:
        m.public_ip(value)
    except ValueError:
        continue
    raise AssertionError(value)
for port in [443,80,3000,5432,65536]:
    try:
        m.origin_for("8.8.8.8",port)
    except ValueError:
        continue
    raise AssertionError(port)
`);
  const artifact = path.join(directory, "synthetic.tgz");
  writeFileSync(artifact, "synthetic-not-an-actual-package");
  writeFileSync(`${artifact}.sha256`, `${"0".repeat(64)}  synthetic.tgz\n`);
  assert.throws(() => python("import sys\nm.verify_archive(m.Path(sys.argv[1]))", [artifact]), /checksum mismatch/);
  const checksum = createHash("sha256").update(readFileSync(artifact)).digest("hex");
  writeFileSync(`${artifact}.sha256`, `${checksum}  synthetic.tgz\n`);
  assert.equal(python("import sys\nprint(m.verify_archive(m.Path(sys.argv[1])))", [artifact]).trim(), checksum);
});

test("VM archive and launch configuration exclude production secrets and do not require Docker on the VM", () => {
  const script = readFileSync("scripts/package-vm.mjs", "utf8");
  assert.match(script, /Caddy checksum mismatch/);
  assert.match(script, /LICENSE\.node/);
  assert.match(script, /--omit=dev/);
  assert.doesNotMatch(script, /copyFileSync\(["']\.env/);
  const ignore = readFileSync(".dockerignore", "utf8");
  for (const entry of [".env*", ".test-build", ".git", "node_modules"]) assert.ok(ignore.split("\n").includes(entry));
  const installer = readFileSync("deploy/vm/install.py", "utf8");
  assert.match(installer, /filter="data"/);
  assert.doesNotMatch(installer, /docker\s+(?:run|compose|build)/);
  assert.match(installer, /Refusing to overwrite an unmanaged file/);
  assert.match(installer, /Nothing|nothing|unrelated/);
});
