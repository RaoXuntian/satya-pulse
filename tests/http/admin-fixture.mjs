import { createHmac, scryptSync } from "node:crypto";

const salt = Buffer.alloc(16, 7);
export const syntheticAdminPassword = "Synthetic browser admin password";
export const syntheticAdminEnvironment = {
  SATYA_PULSE_ADMIN_PASSWORD_HASH: `scrypt$32768$8$1$${salt.toString("hex")}$${scryptSync(syntheticAdminPassword, salt, 32, { N: 32768, r: 8, p: 1, maxmem: 64 * 1024 * 1024 }).toString("hex")}`,
  SATYA_PULSE_AUTH_SECRET: "synthetic-browser-only-signing-key".repeat(2),
};
export function syntheticAdminCookie() {
  const iat = Math.floor(Date.now() / 1000);
  const payload = Buffer.from(JSON.stringify({ v: 1, iat, exp: iat + 43200, nonce: "synthetic-browser-fixture" })).toString("base64url");
  const sig = createHmac("sha256", syntheticAdminEnvironment.SATYA_PULSE_AUTH_SECRET)
    .update(`${syntheticAdminEnvironment.SATYA_PULSE_ADMIN_PASSWORD_HASH}\0${payload}`).digest("base64url");
  return `satya-admin-session=${payload}.${sig}`;
}
