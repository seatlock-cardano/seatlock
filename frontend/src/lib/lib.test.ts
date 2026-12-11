import { describe, expect, it } from "vitest";

import { explain } from "./errors";
import { ada, duration, parseAda } from "./format";
import { phaseOf } from "./phase";
import { href, parseRoute } from "./routes";

const eventId = "ab".repeat(28);
const seat = { txHash: "cd".repeat(32), outputIndex: 3 };
const key = "ef".repeat(32);

describe("routes", () => {
  it("reads back every link the app makes", () => {
    expect(parseRoute(href.home)).toEqual({ page: "home" });
    expect(parseRoute("")).toEqual({ page: "home" });
    expect(parseRoute(href.create)).toEqual({ page: "create" });
    expect(parseRoute(href.tickets)).toEqual({ page: "tickets" });
    expect(parseRoute(href.event(eventId))).toEqual({ page: "event", eventId });
    expect(parseRoute(href.door(eventId))).toEqual({ page: "door", eventId });
    expect(parseRoute(href.ticket(eventId, seat))).toEqual({ page: "door", eventId, seat });
    expect(parseRoute(href.doorKey(eventId, key))).toEqual({ page: "door", eventId, doorKey: key });
    for (const mintBadge of [true, false]) {
      const approval = { signature: "01".repeat(64), mintBadge };
      expect(parseRoute(href.claim(eventId, seat, approval))).toEqual({
        page: "claim",
        eventId,
        seat,
        approval,
      });
    }
  });

  it("refuses broken links", () => {
    for (const hash of [
      "#/nope",
      "#/event/",
      `#/event/${eventId}x`,
      `#/event/${eventId.slice(2)}`,
      `#/door/${eventId}/${seat.txHash}`,
      `#/door/${eventId}/key/abc`,
      `#/claim/${eventId}/${seat.txHash}.0/${key}/1`,
      `${href.claim(eventId, seat, { signature: "01".repeat(64), mintBadge: true })}1`,
    ]) {
      expect(parseRoute(hash), hash).toEqual({ page: "missing" });
    }
  });
});

describe("amounts", () => {
  it("shows lovelace as ADA", () => {
    expect(ada(10_000_000n)).toBe("10 ADA");
    expect(ada(2_500_000n)).toBe("2.5 ADA");
    expect(ada(1n)).toBe("0.000001 ADA");
  });

  it("reads typed ADA exactly", () => {
    expect(parseAda("10")).toBe(10_000_000n);
    expect(parseAda(" 2.5 ")).toBe(2_500_000n);
    expect(parseAda("0.000001")).toBe(1n);
    for (const text of ["", "-1", "1e3", "ten", "1.2345678", "1,000", ".5"]) {
      expect(parseAda(text), text).toBeNull();
    }
  });

  it("describes durations", () => {
    expect(duration(7 * 86_400_000)).toBe("7 days");
    expect(duration(3_600_000)).toBe("1 hour");
  });
});

describe("phases", () => {
  const record = { status: "active", eventStart: 100, claimDeadline: 200 } as unknown as Parameters<
    typeof phaseOf
  >[0];

  it("follows the event's times", () => {
    expect(phaseOf(record, 99)).toBe("open");
    expect(phaseOf(record, 100)).toBe("checkin");
    expect(phaseOf(record, 199)).toBe("checkin");
    expect(phaseOf(record, 200)).toBe("closed");
  });

  it("stays cancelled", () => {
    expect(phaseOf({ ...record, status: "cancelled" }, 150)).toBe("cancelled");
  });
});

describe("explain", () => {
  it("recognizes a wallet's refusal, in any form", () => {
    for (const error of [
      { code: 2, info: "user declined to sign tx" },
      new Error("User rejected the request"),
      { message: "failed", cause: { code: 2, info: "User declined" } },
    ]) {
      expect(explain(error)).toMatch(/You declined/);
    }
  });

  it("never shows nothing", () => {
    for (const error of [undefined, null, {}, new Error("")]) {
      expect(explain(error)).toMatch(/Something went wrong/);
    }
  });
});

describe("scanned codes", () => {
  it("a full ticket link parses after its #", () => {
    const text = `https://example.com/app/${href.ticket(eventId, seat)}`;
    expect(parseRoute(text.slice(text.indexOf("#")))).toEqual({ page: "door", eventId, seat });
  });
});
