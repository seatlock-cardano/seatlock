import { pbkdf2 } from "@noble/hashes/pbkdf2";
import { sha512 } from "@noble/hashes/sha2";
import { Buffer } from "buffer";

// The parts of Node's `crypto` that Mesh uses, on the browser's own.

export function randomFillSync<T extends Uint8Array>(bytes: T): T {
  return globalThis.crypto.getRandomValues(bytes);
}

export function randomBytes(length: number): Buffer {
  return Buffer.from(randomFillSync(new Uint8Array(length)));
}

export function pbkdf2Sync(
  password: string | Uint8Array,
  salt: string | Uint8Array,
  c: number,
  dkLen: number,
  digest: string,
): Buffer {
  if (digest !== "sha512") throw new Error(`Unsupported digest "${digest}"`);
  return Buffer.from(pbkdf2(sha512, password, salt, { c, dkLen }));
}

export default { randomFillSync, randomBytes, pbkdf2Sync };
