/// <reference types="vite/client" />

/** How the server reaches the chain, set in vite.config.ts. Holds no keys. */
declare const __CHAIN__: {
  kind: "yaci" | "blockfrost" | "koios";
  network: "devnet" | "preview" | "preprod" | "mainnet";
};
