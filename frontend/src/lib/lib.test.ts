import { type EventDetails, newScannerKey } from "seatlock-off-chain";
import { afterEach, describe, expect, it, vi } from "vitest";

import { doorKeys } from "./door";
import { calendarFile, fileName } from "./calendar";
import { explain } from "./errors";
import { ada, adaUnit, duration, parseAda, plural, soon } from "./format";
import { blur, distance, readPlace } from "./geo";
import { bytesIn, decimal, text, webAddress, wholeNumber } from "./input";
import { attendanceNeeded, moneyOf, phaseOf, setPeriods } from "./phase";
import { href, parseRoute } from "./routes";
import {
  isIn,
  nearFirst,
  NOWHERE,
  pinAt,
  placeOptions,
  savedWhere,
  showArea,
  whereDetails,
  whereOf,
  whereProblem,
} from "./where";

const eventId = "ab".repeat(28);
const seat = { txHash: "cd".repeat(32), outputIndex: 3 };
const key = "ef".repeat(32);

describe("routes", () => {
  it("reads back every link the app makes", () => {
    expect(parseRoute(href.home)).toEqual({ page: "home" });
    expect(parseRoute("")).toEqual({ page: "home" });
    expect(parseRoute(href.create)).toEqual({ page: "create" });
    expect(parseRoute(href.tickets)).toEqual({ page: "tickets" });
    expect(parseRoute(href.hosting)).toEqual({ page: "hosting" });
    expect(parseRoute(href.how)).toEqual({ page: "how" });
    expect(parseRoute(href.manage(eventId))).toEqual({ page: "manage", eventId, isNew: false });
    expect(parseRoute(href.created(eventId))).toEqual({ page: "manage", eventId, isNew: true });
    expect(parseRoute(href.event(eventId))).toEqual({ page: "event", eventId });
    expect(parseRoute(href.door(eventId))).toEqual({ page: "door", eventId });
    expect(parseRoute(href.ticket(eventId, seat))).toEqual({ page: "door", eventId, seat });
    expect(parseRoute(href.doorKey(eventId, key))).toEqual({ page: "door", eventId, doorKey: key });
    const signature = "01".repeat(64);
    const forSeat = { kind: "seat", signature } as const;
    expect(parseRoute(href.claim(eventId, seat, forSeat))).toEqual({
      page: "claim",
      eventId,
      seat,
      approval: forSeat,
    });
    // Links from before every check-in gave a badge still work.
    expect(parseRoute(`${href.claim(eventId, seat, forSeat)}/1`)).toEqual(
      parseRoute(href.claim(eventId, seat, forSeat)),
    );
    const atDoor = { kind: "door", time: 1_797_000_000_000, signature } as const;
    expect(parseRoute(href.checkIn(eventId, atDoor))).toEqual({
      page: "claim",
      eventId,
      approval: atDoor,
    });
    expect(parseRoute(href.screen(eventId))).toEqual({ page: "screen", eventId });
    expect(parseRoute(href.admin)).toEqual({ page: "admin" });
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
      `${href.claim(eventId, seat, { kind: "seat", signature: "01".repeat(64) })}1`,
      `#/in/${eventId}/-5/${"01".repeat(64)}`,
      `#/screen/${eventId}/x`,
    ]) {
      expect(parseRoute(hash), hash).toEqual({ page: "missing" });
    }
  });
});

describe("amounts", () => {
  it("shows lovelace with the network unit", () => {
    expect(ada(10_000_000n)).toBe(`10 ${adaUnit}`);
    expect(ada(2_500_000n)).toBe(`2.5 ${adaUnit}`);
    expect(ada(1n)).toBe(`0.000001 ${adaUnit}`);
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
  it("holds the money, waits for reports, then decides", () => {
    setPeriods({ reviewMs: 50, decisionMs: 100 });
    expect(moneyOf(record, 199)).toBe("held");
    expect(moneyOf(record, 200)).toBe("review");
    expect(moneyOf(record, 250)).toBe("review");
    expect(moneyOf(record, 251)).toBe("deciding");
    expect(moneyOf(record, 350)).toBe("deciding");
    expect(moneyOf(record, 351)).toBe("refunding");
    expect(moneyOf({ ...record, status: "confirmed" }, 999)).toBe("confirmed");
    expect(moneyOf({ ...record, status: "cancelled" }, 150)).toBe("refunding");
  });

  it("needs 60% of guests, rounded up", () => {
    expect([0, 1, 2, 5, 10, 60].map(attendanceNeeded)).toEqual([0, 1, 2, 3, 6, 36]);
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

describe("dates and counts", () => {
  it("says when, in words", () => {
    const now = new Date(2026, 11, 11, 23, 30).getTime();
    expect(soon(new Date(2026, 11, 11, 23, 59).getTime(), now)).toBe("Today");
    expect(soon(new Date(2026, 11, 12, 0, 1).getTime(), now)).toBe("Tomorrow");
    expect(soon(new Date(2026, 11, 13, 9).getTime(), now)).not.toMatch(/Today|Tomorrow/);
  });

  it("counts in good English", () => {
    expect([plural(0, "seat"), plural(1, "seat"), plural(2, "seat")]).toEqual([
      "0 seats",
      "1 seat",
      "2 seats",
    ]);
  });
});

describe("calendar files", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("are valid, whatever the event is called", () => {
    vi.stubGlobal("location", { origin: "https://seatlock.example", pathname: "/" });
    const name = "Talks, food; and\\or more\nEND:VEVENT";
    const event = {
      eventId,
      record: { name, eventStart: Date.UTC(2026, 11, 14, 11), eventEnd: Date.UTC(2026, 11, 14, 14) },
    } as unknown as Parameters<typeof calendarFile>[0];
    const file = calendarFile(event, { place: "Hall ☕ ".repeat(30) });
    expect(file).toContain("DTSTART:20261214T110000Z\r\n");
    expect(file).toContain("SUMMARY:Talks\\, food\\; and\\\\or more\\nEND:VEVENT\r\n");
    expect(file.match(/^END:VEVENT\r$/gm)).toHaveLength(1);
    for (const line of file.split("\r\n")) {
      expect(new TextEncoder().encode(line).length).toBeLessThanOrEqual(75);
    }
  });

  it("have a safe name", () => {
    expect(fileName("Kampala: Meet-up #2!")).toBe("kampala-meet-up-2");
    expect(fileName("☕")).toBe("event");
  });
});

describe("door keys", () => {
  afterEach(() => vi.unstubAllGlobals());

  it("are never lost when a replacement doesn't reach the chain", () => {
    const kept = new Map<string, string>();
    vi.stubGlobal("localStorage", {
      getItem: (name: string) => kept.get(name) ?? null,
      setItem: (name: string, value: string) => void kept.set(name, value),
    });
    const keys = [1, 2, 3].map(() => newScannerKey());
    const has = (n: number) =>
      doorKeys.for({ eventId, record: { scannerKey: keys[n]!.publicKey } } as never) ===
      keys[n]!.secretKey;
    // As saved by the version before this one.
    kept.set(`seatlock:door:${eventId}`, keys[0]!.secretKey);
    kept.set(`seatlock:door-next:${eventId}`, keys[1]!.secretKey);
    expect([0, 1, 2].map(has)).toEqual([true, true, false]);
    doorKeys.add(eventId, keys[2]!.secretKey);
    doorKeys.add(eventId, "not a key");
    expect([0, 1, 2].map(has)).toEqual([true, true, true]);
  });
});

describe("places", () => {
  const kampala = { lat: 0.3476, lon: 32.5825 };
  const nairobi = { lat: -1.2864, lon: 36.8172 };
  const found = {
    ...kampala,
    name: "Acacia Mall, Cooper Road, Kampala",
    city: "Kampala",
    country: "Uganda",
  };

  it("measures distances", () => {
    expect(distance(kampala, kampala)).toBe(0);
    expect(distance(kampala, nairobi)).toBeGreaterThan(495);
    expect(distance(kampala, nairobi)).toBeLessThan(515);
    // Either side of the date line.
    expect(distance({ lat: 0, lon: 179.9 }, { lat: 0, lon: -179.9 })).toBeLessThan(23);
  });

  it("reads what the map service finds", () => {
    expect(
      readPlace({
        lat: "0.33756781",
        lon: "32.58671234",
        display_name: "Acacia Mall, Cooper Road, Kololo, Kampala, Central Region, 12345, Uganda",
        address: { city: "Kampala", postcode: "12345", country: "Uganda" },
      }),
    ).toEqual({
      lat: 0.33757,
      lon: 32.58671,
      name: "Acacia Mall, Cooper Road, Kololo, Kampala",
      city: "Kampala",
      country: "Uganda",
    });
  });

  it("keeps what the organizer wrote when the pin moves", () => {
    const filled = pinAt(NOWHERE, found);
    expect(filled.place).toBe(found.name);
    expect(pinAt(filled, { ...found, name: "Elsewhere" }).place).toBe("Elsewhere");
    expect(pinAt({ ...filled, place: "Room 4" }, { ...found, name: "Elsewhere" }).place).toBe("Room 4");
  });

  it("publishes the area only, if asked", () => {
    const { place, location } = whereDetails(showArea(pinAt(NOWHERE, found), true));
    expect(place).toBe("Kampala, Uganda");
    expect(location).toEqual({ ...blur(kampala), approximate: true });
    expect(location).not.toMatchObject(kampala);
    // An area is never turned into an exact place it isn't.
    const again = whereOf({ place: "Kampala", location });
    expect(showArea(again, false).pin).toBeNull();
  });

  it("goes both ways between a form and an event", () => {
    const venue: EventDetails = { place: "Hall", city: "Kampala", country: "Uganda", location: kampala };
    const online: EventDetails = { place: "Zoom", online: true };
    for (const details of [venue, online]) {
      expect(whereDetails(whereOf(details))).toEqual(expect.objectContaining(details));
      expect(whereProblem(whereOf(details))).toBeUndefined();
    }
    expect(whereProblem(NOWHERE)).toBeDefined();
    expect(whereProblem({ ...NOWHERE, kind: "online" })).toBeUndefined();
    // Online events are not in a place, even if one was picked first.
    expect(whereDetails({ ...pinAt(NOWHERE, found), kind: "online" }).location).toBeUndefined();
  });

  it("survives a broken draft", () => {
    for (const saved of [undefined, null, 4, "x", [], { pin: { lat: "1" } }, { pin: 3 }]) {
      expect(savedWhere(saved)).toEqual(NOWHERE);
    }
    expect(savedWhere(pinAt(NOWHERE, found))).toEqual(pinAt(NOWHERE, found));
  });

  it("finds events by place, and leaves none out", () => {
    const all = (
      [
        { city: "Nairobi", country: "Kenya", location: nairobi },
        { city: "Kampala", country: "Uganda", location: kampala },
        { city: "kampala", country: "uganda" },
        { online: true },
        { place: "Somewhere" },
      ] as EventDetails[]
    ).map((details) => ({ details }) as Parameters<typeof nearFirst>[0][number]);
    const count = (choice: string, here?: typeof kampala) =>
      all.filter(({ details }) => isIn(details, choice, here)).length;

    const { online, countries } = placeOptions(all);
    expect(online).toBe(true);
    expect(countries.map(({ name }) => name)).toEqual(["Kenya", "Uganda"]);
    const [, uganda] = countries;
    expect(uganda!.cities).toHaveLength(1);
    expect(count(uganda!.all)).toBe(2);
    expect(count(uganda!.cities[0]![0])).toBe(2);
    expect(count("")).toBe(5);
    expect(count("online")).toBe(1);
    expect(count("near:50", kampala)).toBe(1);
    expect(count("near:1000", kampala)).toBe(2);

    const { near, others } = nearFirst(all, kampala);
    expect(near).toEqual([all[1]]);
    expect([...near, ...others]).toHaveLength(all.length);
  });
});

describe("fields", () => {
  it("take whole numbers only", () => {
    const guard = wholeNumber(4);
    expect(guard("12", "1")).toBe("12");
    expect(guard("12a", "12")).toBe("12");
    for (const bad of ["1.5", "-1", "1e3", "12345"]) expect(guard(bad, "1"), bad).toBe("1");
    expect(guard("1,000", "")).toBe("1000");
    expect(guard("007", "")).toBe("7");
    expect(guard("", "7")).toBe("");
  });

  it("take amounts only", () => {
    const guard = decimal(2);
    for (const good of ["", "2", "2.", "2.5", "0.05"]) expect(guard(good, "9")).toBe(good);
    expect(guard("2,5", "2")).toBe("2.5");
    expect(guard(".5", "")).toBe("0.5");
    for (const bad of ["x", "2.5.1", "2.555", "-2", "1e5"]) expect(guard(bad, "2"), bad).toBe("2");
  });

  it("hold no more text than fits", () => {
    const guard = text(8);
    expect(guard("12345678", "")).toBe("12345678");
    expect(guard("123456789", "12345678")).toBe("12345678");
    // Typing in the middle of a full box doesn't push out its end.
    expect(guard("1x2345678", "12345678")).toBe("12345678");
    // Never half a character.
    expect(guard("☕☕☕", "")).toBe("☕☕");
    expect(bytesIn(guard("é".repeat(9), ""))).toBe(8);
    expect(guard("a\nb\u0000", "")).toBe("ab");
    expect(text(8, { lines: true })("a\nb", "")).toBe("a\nb");
    expect(webAddress(30)(" https://a b.com ", "")).toBe("https://ab.com");
  });
});
