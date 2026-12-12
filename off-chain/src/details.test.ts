import { describe, expect, it } from "vitest";

import {
  REASON_LIMIT,
  reasonProblem,
  leaveFromMetadata,
  leaveToMetadata,
  detailsFromMetadata,
  detailsProblems,
  detailsToMetadata,
  type EventDetails,
} from "./details.js";

const eventId = "ab".repeat(28);
/** As it comes back from an indexer. */
const roundTrip = (details: EventDetails) =>
  detailsFromMetadata(eventId, JSON.parse(JSON.stringify(detailsToMetadata(eventId, details))));

describe("event details", () => {
  it("survive the trip through metadata", () => {
    const details: EventDetails = {
      description: `Line one\n${"Kampala ☕ é 👋 ".repeat(40).trim()}`,
      host: "Cardano Kampala",
      place: "Plot 12, Kampala Road",
      link: "https://example.com/event",
      cover: 3,
      capacity: 40,
      unlisted: true,
      city: "Kampala",
      country: "Uganda",
      location: { lat: 0.34759, lon: 32.58252 },
    };
    expect(roundTrip(details)).toEqual(details);

    // South and west of zero, and only roughly.
    const location = { lat: -22.9068, lon: -43.17, approximate: true };
    expect(roundTrip({ location, online: true })).toEqual({ location, online: true });
    expect(roundTrip({ location: { lat: 0, lon: 0 } })).toEqual({ location: { lat: 0, lon: 0 } });
 
    // The event's picture, and whether badges show it.
    const image = `https://images.example.com/${"p".repeat(200)}.jpg`;
    expect(roundTrip({ image, badgeImage: true })).toEqual({ image, badgeImage: true });
    expect(roundTrip({ image })).toEqual({ image });
    // Badges cannot show a picture there is not.
    expect(roundTrip({ badgeImage: true })).toEqual({});
  });

  it("never make a string over 64 bytes, nor cut a character", () => {
    const text = "👋".repeat(100);
    const metadata = detailsToMetadata(eventId, { description: text }) as Record<
      string,
      { description: string[] }
    >;
    const parts = metadata[eventId]!.description;
    for (const part of parts) expect(new TextEncoder().encode(part).length).toBeLessThanOrEqual(64);
    expect(parts.join("")).toBe(text);
  });

  it("need no metadata when there are none", () => {
    expect(detailsToMetadata(eventId, {})).toBeNull();
    expect(detailsToMetadata(eventId, { description: "  ", unlisted: false })).toBeNull();
  });

  it("ignore what does not fit", () => {
    for (const junk of [undefined, null, 5, "x", [], {}, { [eventId]: null }, { [eventId]: [] }]) {
      expect(detailsFromMetadata(eventId, junk)).toEqual({});
    }
    expect(
      detailsFromMetadata(eventId, {
        [eventId]: {
          description: [1, 2],
          host: "x".repeat(65),
          place: "ok",
          link: "javascript:alert(1)",
          capacity: -1,
          cover: "nope",
          unlisted: 2,
          at: [9_100_000, 0],
          online: "yes",
        },
      }),
    ).toEqual({ place: "ok" });
    for (const at of [[1], [1, 2, 3], ["x", 1], [1.5, 1], "1,2", null, [null, {}]]) {
      expect(detailsFromMetadata(eventId, { [eventId]: { at } }).location, JSON.stringify(at)).toBeUndefined();
    }
    expect(detailsFromMetadata(eventId, { ["cd".repeat(28)]: { place: "elsewhere" } })).toEqual({});
  });

  it("drop characters that hide", () => {
    const value = { [eventId]: { host: "a‮b\u0000c", description: "one\ntwo" } };
    expect(detailsFromMetadata(eventId, value)).toEqual({ host: "abc", description: "one\ntwo" });
  });

  it("say what is wrong", () => {
    expect(detailsProblems({ link: "example.com", capacity: 0.5, host: "x".repeat(65) })).toHaveLength(3);
    expect(detailsProblems({ link: "https://example.com", capacity: 5 })).toEqual([]);
    expect(detailsProblems({ location: { lat: 91, lon: 0 } })).toHaveLength(1);
    expect(detailsProblems({ location: { lat: NaN, lon: 0 } })).toHaveLength(1);
    expect(detailsProblems({ image: "javascript:alert(1)" })).toHaveLength(1);
    expect(detailsProblems({ image: `https://example.com/${"x".repeat(300)}` })).toHaveLength(1);
  });

  it("carry a guest's reason for leaving, and nothing hidden", () => {
    const reason = "I can’t make it 🙏 — family\u200b emergency.".repeat(3);
    const trip = (r: string) =>
      leaveFromMetadata(eventId, JSON.parse(JSON.stringify(leaveToMetadata(eventId, r))));
    // The hidden space becomes a plain one.
    expect(trip(reason)).toBe(reason.replaceAll("\u200b", " ").replace(/\s+/g, " ").trim());
    expect(trip(" Plans\nchanged ")).toBe("Plans changed");
    // Another event's reason, or details, are not one.
    expect(leaveFromMetadata("cd".repeat(28), leaveToMetadata(eventId, "x"))).toBeUndefined();
    expect(leaveFromMetadata(eventId, detailsToMetadata(eventId, { host: "x" }))).toBeUndefined();
    expect(reasonProblem("  ")).toMatch(/Say why/);
    expect(reasonProblem("é".repeat(REASON_LIMIT))).toMatch(/too long/);
    expect(reasonProblem("Plans changed")).toBeNull();
  });
});
