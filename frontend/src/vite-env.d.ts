/// <reference types="vite/client" />

/** How the server reaches the chain, set in vite.config.ts. Holds no keys. */
declare const __CHAIN__: {
  kind: "yaci" | "blockfrost" | "koios";
  network: "devnet" | "preview" | "preprod" | "mainnet";
};

/** Which build this is, set in vite.config.ts: a release tag such as v0.1.0, or a git description. */
declare const __BUILD__: {
  version: string;
  commit: string | null;
};
