// Real loopback descendants for shutdown regressions; no product or external data.
const { spawn } = require("node:child_process");
if (process.argv[2] === "leaf") {
  const server = require("node:http").createServer((_request, response) => response.end("synthetic process fixture"));
  server.listen(0, "127.0.0.1", () => process.send({ port: server.address().port, pid: process.pid }));
  process.on("SIGTERM", () => {
    process.stdout.write("LEAF_SIGTERM\n");
    if (process.argv[3] === "graceful") server.close(() => process.exit(0));
  });
} else {
  const independent = process.argv[2] === "orphan-detached";
  const nested = process.argv[2] === "nested" || independent;
  const child = spawn(process.execPath, [__filename, "leaf", process.argv[3] || "ignore"],
    { detached: nested, stdio: ["ignore", independent ? "ignore" : "inherit", independent ? "ignore" : "inherit", "ipc"] });
  child.once("message", (value) => process.stdout.write(`${JSON.stringify(value)}\n`, () => {
    if (independent) { child.disconnect(); child.unref(); process.exit(0); }
  }));
  process.on("SIGTERM", () => process.exit(0));
}
