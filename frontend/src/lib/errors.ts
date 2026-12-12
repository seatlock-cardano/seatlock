import { adaUnit } from "./format";

/** An error in words the person can act on. */
export function explain(error: unknown): string {
  const { code, message = "", info = "", cause } = (error ?? {}) as {
    code?: unknown;
    message?: string;
    info?: string;
    cause?: { code?: unknown; info?: string; message?: string };
  };
  const text = [message, info, cause?.info, cause?.message].filter(Boolean).join(" ");

  if (/declin|reject(ed)? by user|user (rejected|cancel)|denied/i.test(text)) {
    return "You declined it in your wallet. Nothing was sent.";
  }
  if (/account.{0,9}chang/i.test(text)) {
    return "Your wallet switched to another account. Disconnect it here, then connect again.";
  }
  switch (code) {
    case "INSUFFICIENT_FUNDS":
      return `Your wallet does not have enough ${adaUnit} for this and the network fee.`;
    case "INSUFFICIENT_COLLATERAL":
      return `Your wallet needs about 5 more ${adaUnit}, held as collateral while the contract runs. It is not spent.`;
    case "EVALUATION_FAILED":
      return "The contract refused this. Reload the page: the event may have changed, or the protocol may be paused.";
    case "PROVIDER_FAILED":
      return "The network service did not answer. Wait a moment and try again.";
    case "UTXO_NOT_FOUND":
      return "Someone else's transaction changed this first. Reload the page and try again.";
    case "REJECTED":
      return "The network refused this transaction. Reload the page and try again.";
  }
  if (/failed to fetch|network ?error|ECONNREFUSED|status code 5\d\d/i.test(text)) {
    return "The network service did not answer. Check your connection and try again.";
  }
  return String(message) || (typeof error === "string" ? error : "Something went wrong. Try again.");
}
