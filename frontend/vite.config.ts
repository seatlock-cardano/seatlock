import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { fileURLToPath } from "node:url";

import react from "@vitejs/plugin-react";
import { defineConfig, loadEnv, type ProxyOptions } from "vite";

const at = (path: string) => fileURLToPath(new URL(path, import.meta.url));

/**
 * How the app reaches the chain. Requests go through this server, so an API key
 * never reaches the browser. The first of these that is set wins:
 *
 *   INDEXER_URL          a local devnet (from the shared ../.env, see AGENTS.md)
 *   BLOCKFROST_API_KEY   Blockfrost
 *   KOIOS_API_KEY        Koios
 *   none of them         Koios, without a key
 */
function chain(mode: string) {
  const env = { ...loadEnv(mode, at(".."), ""), ...loadEnv(mode, at("."), ""), ...process.env };
  const read = (key: string) => (env[key] ?? "").trim();
  const network = read("CARDANO_NETWORK") || "preprod";

  if (read("INDEXER_URL")) {
    const faucet = read("YACI_ADMIN_URL") || "http://localhost:10000";
    return {
      config: { kind: "yaci", network: "devnet" },
      proxy: {
        "/chain": forward(read("INDEXER_URL")),
        "/faucet": { target: faucet, changeOrigin: true, rewrite: (p: string) => p.slice(7) },
      },
    };
  }
  if (read("BLOCKFROST_API_KEY")) {
    const url = `https://cardano-${network}.blockfrost.io/api/v0`;
    return {
      config: { kind: "blockfrost", network },
      proxy: { "/chain": forward(url, { project_id: read("BLOCKFROST_API_KEY") }) },
    };
  }
  const host = network === "mainnet" ? "api" : network;
  const token = read("KOIOS_API_KEY");
  return {
    config: { kind: "koios", network },
    proxy: {
      "/chain": forward(
        `https://${host}.koios.rest/api/v1`,
        token ? { authorization: `Bearer ${token}` } : {},
      ),
    },
  };
}

function forward(url: string, headers: Record<string, string> = {}): ProxyOptions {
  const { origin, pathname } = new URL(url);
  const base = pathname.replace(/\/$/, "");
  return {
    target: origin,
    changeOrigin: true,
    rewrite: (path) => base + path.slice("/chain".length),
    configure: (proxy) =>
      proxy.on("proxyReq", (request) => {
        // Never pass on what the browser sent along: no cookies, no fake key.
        for (const name of ["authorization", "cookie", "origin", "referer"]) {
          request.removeHeader(name);
        }
        for (const [name, value] of Object.entries(headers)) request.setHeader(name, value);
      }),
  };
}

/**
 * Which build this is. A release sets SEATLOCK_VERSION to its tag (v0.1.0);
 * otherwise it comes from git, and outside git from package.json.
 */
function release() {
  const git = (...args: string[]) => {
    try {
      return execFileSync("git", args, { cwd: at("."), stdio: ["ignore", "pipe", "ignore"] }).toString().trim();
    } catch {
      return "";
    }
  };
  const { version: own } = JSON.parse(readFileSync(at("package.json"), "utf8")) as { version: string };
  const version =
    (process.env.SEATLOCK_VERSION ?? "").trim() || git("describe", "--tags", "--always", "--dirty") || `v${own}`;
  return { version, commit: git("rev-parse", "HEAD") || null };
}

export default defineConfig(({ mode }) => {
  const { config, proxy } = chain(mode);
  const build = release();
  return {
    plugins: [
      react(),
      {
        // The page's own text, before the app runs: "ADA" on mainnet, "tADA" elsewhere.
        name: "ada-unit",
        transformIndexHtml: {
          order: "pre",
          handler: (html) => html.replaceAll("{{ADA}}", config.network === "mainnet" ? "ADA" : "tADA"),
        },
      },
      {
        // /version.json says which build is online, for people and for deploy/deploy.sh.
        name: "version-file",
        apply: "build",
        generateBundle() {
          this.emitFile({
            type: "asset",
            fileName: "version.json",
            source: `${JSON.stringify({ ...build, network: config.network, built: new Date().toISOString() }, null, 2)}\n`,
          });
        },
      },
    ],
    define: {
      global: "globalThis",
      __CHAIN__: JSON.stringify(config),
      __BUILD__: JSON.stringify(build),
    },
    resolve: {
      // What Mesh needs from Node.
      alias: {
        buffer: at("node_modules/buffer/index.js"),
        crypto: at("src/shims/crypto.ts"),
        events: at("node_modules/events/events.js"),
        stream: at("node_modules/stream-browserify/index.js"),
      },
    },
    server: { proxy, fs: { allow: [".."] } },
    preview: { proxy },
    // Mesh and its script evaluator are large; the evaluator loads on demand.
    build: { target: "es2022", chunkSizeWarningLimit: 4000 },
  };
});
