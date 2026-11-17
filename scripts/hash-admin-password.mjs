#!/usr/bin/env node
import { randomBytes, scrypt } from "node:crypto";
import { createInterface } from "node:readline";
import { Writable } from "node:stream";

if (process.argv.length !== 2) {
  console.error("Command-line arguments are not accepted. Enter the password through stdin.");
  process.exit(1);
}

// Read from stdin, never argv or environment, to keep passwords out of process listings and shell history.
const input = process.stdin;
let password = "";
if (input.isTTY) {
  const muted = new Writable({ write(_chunk, _encoding, callback) { callback(); } });
  const readline = createInterface({ input, output: muted, terminal: true });
  process.stderr.write("Admin password (hidden): ");
  password = await new Promise(resolve => readline.question("", resolve));
  readline.close();
  process.stderr.write("\n");
} else {
  input.setEncoding("utf8");
  for await (const chunk of input) {
    password += chunk;
    if (Buffer.byteLength(password) > 1026) throw new Error("Password is too long");
  }
  password = password.replace(/\r?\n$/, "");
}
if (Buffer.byteLength(password) < 12 || Buffer.byteLength(password) > 1024 || /[\r\n]/.test(password)) {
  throw new Error("Use a single-line password of 12–1024 UTF-8 bytes");
}
const salt = randomBytes(16);
const digest = await new Promise((resolve, reject) => scrypt(password, salt, 32,
  { N: 32768, r: 8, p: 1, maxmem: 64 * 1024 * 1024 }, (error, key) => error ? reject(error) : resolve(key)));
password = "";
process.stdout.write(`scrypt$32768$8$1$${salt.toString("hex")}$${digest.toString("hex")}\n`);
