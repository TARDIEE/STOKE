import { spawn } from "node:child_process";
import { existsSync } from "node:fs";
import { isIPv4 } from "node:net";
import { networkInterfaces, platform } from "node:os";
import { fileURLToPath } from "node:url";
import path from "node:path";

const root = fileURLToPath(new URL("../", import.meta.url));
const mobile = path.join(root, "mobile");
const next = path.join(root, "node_modules/next/dist/bin/next");
const expo = path.join(mobile, "node_modules/expo/bin/cli");

function options(args) {
  const result = { webPort: 3000, metroPort: 8081 };
  for (let i = 0; i < args.length; i++) {
    const name = args[i];
    if (name === "--help") return { help: true };
    if (!["--ip", "--web-port", "--metro-port"].includes(name)) throw new Error(`Unknown option: ${name}`);
    const value = args[++i];
    if (name === "--ip") {
      if (!value || !isIPv4(value) || value.startsWith("127.") || value === "0.0.0.0") {
        throw new Error("Use your computer’s Wi-Fi IPv4 address with --ip.");
      }
      result.ip = value;
    } else {
      if (!/^\d+$/.test(value ?? "") || Number(value) < 1024 || Number(value) > 65535) {
        throw new Error(`Specify a port between 1024 and 65535 for ${name}.`);
      }
      result[name === "--web-port" ? "webPort" : "metroPort"] = Number(value);
    }
  }
  if (result.webPort === result.metroPort) throw new Error("The web and Expo ports must be different.");
  return result;
}

function wifiIp() {
  return Object.entries(networkInterfaces())
    .filter(([name]) => !/wsl|hyper-v|vEthernet|tailscale|docker|virtualbox|vmware|wireguard|loopback/i.test(name))
    .flatMap(([name, addresses]) => (addresses ?? [])
      .filter((item) => item.family === "IPv4" && !item.internal && !item.address.startsWith("169.254."))
      .map((item) => ({ address: item.address, score: /wi[- ]?fi|wlan|wireless|^wl/i.test(name) ? 2 : 1 })))
    .sort((a, b) => b.score - a.score)[0]?.address;
}

const children = new Set();
let stopping = false;
function finish(code) {
  if (stopping) return;
  stopping = true;
  for (const child of children) child.kill();
  process.exitCode = code;
}

process.on("SIGINT", () => finish(130));
process.on("SIGTERM", () => finish(143));

function run(command, args, cwd, env = process.env) {
  const child = spawn(command, args, { cwd, env, stdio: "inherit" });
  children.add(child);
  return new Promise((resolve, reject) => {
    child.once("error", (error) => { children.delete(child); reject(error); });
    child.once("exit", (code, signal) => { children.delete(child); resolve(code ?? (signal ? 1 : 0)); });
  });
}

function install(args, cwd) {
  if (platform() === "win32") {
    // All arguments are fixed strings selected by this script, never user input.
    return run(process.env.ComSpec || "cmd.exe", ["/d", "/s", "/c", "npm.cmd", ...args], cwd);
  }
  return run("npm", args, cwd);
}

async function waitForWeb(port) {
  for (let attempt = 0; attempt < 90 && !stopping; attempt++) {
    try {
      const res = await fetch(`http://127.0.0.1:${port}/api/health`, { signal: AbortSignal.timeout(3000) });
      if (res.ok) return;
    } catch { /* Still starting. */ }
    await new Promise((resolve) => setTimeout(resolve, 1000));
  }
  throw new Error("The web preview did not become ready. Check the server output above.");
}

async function main() {
  const config = options(process.argv.slice(2));
  if (config.help) {
    console.log("npm run expo:phone -- [--ip LAN_IPV4] [--web-port 3000] [--metro-port 8081]");
    return;
  }
  const ip = config.ip ?? wifiIp();
  if (!ip) throw new Error("No LAN address found. Join Wi-Fi or pass --ip with your computer’s IPv4 address.");
  const { webPort, metroPort } = config;
  if (!existsSync(next)) {
    console.log("Installing the web dependencies…");
    const installed = await install(["ci", "--no-audit", "--no-fund"], root);
    if (stopping) return;
    if (installed !== 0 && await install(["install", "--no-save", "--package-lock=false", "--no-audit", "--no-fund"], root) !== 0) {
      throw new Error("Couldn’t install the web dependencies.");
    }
  }
  if (stopping) return;
  if (!existsSync(expo)) {
    console.log("Installing the Expo dependencies…");
    if (await install(["ci", "--no-audit", "--no-fund"], mobile) !== 0) throw new Error("Couldn’t install the Expo dependencies.");
  }
  if (stopping) return;
  // Check the ports before launch so we never connect Expo to a different project.
  for (const port of [webPort, metroPort]) {
    const { createServer } = await import("node:net");
    await new Promise((resolve, reject) => {
      const server = createServer();
      server.once("error", () => reject(new Error(`Port ${port} is already in use. Stop the other server or choose a different port.`)));
      server.listen(port, "0.0.0.0", () => server.close(resolve));
    });
  }
  const url = `http://${ip}:${webPort}`;
  console.log(`Starting the Stoke web preview at ${url}`);
  const web = run(process.execPath, [next, "dev", "--hostname", "0.0.0.0", "--port", String(webPort)], root);
  void web.then((code) => { if (!stopping) { console.error("The Stoke web preview closed."); finish(code || 1); } }).catch((e) => { if (!stopping) { console.error(e.message); finish(1); } });
  await waitForWeb(webPort);
  if (stopping) return;
  console.log(`\nAndroid: join the same Wi-Fi, open Expo Go, and scan the QR below.\nWeb preview: ${url}\nKeep this terminal open. Press Ctrl+C to stop both servers.\n`);
  const code = await run(process.execPath, [expo, "start", "--lan", "--go", "--port", String(metroPort)], mobile, {
    ...process.env, EXPO_PUBLIC_STOKE_URL: url, REACT_NATIVE_PACKAGER_HOSTNAME: ip,
  });
  finish(code);
}

main().catch((error) => { if (!stopping) { console.error(error.message); finish(1); } });
