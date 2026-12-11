import type { SeatLockEvent, EventDetails } from "seatlock-off-chain";

import { placeOf } from "./where";
import { href, link } from "./routes";

const stamp = (ms: number) => new Date(ms).toISOString().replace(/[-:]|\.\d{3}/g, "");
const escape = (text: string) => text.replace(/[\\;,]/g, "\\$&").replace(/\r\n?|\n/g, "\\n");

/** Lines of a calendar file hold 75 bytes at most; the rest is carried over. */
function fold(line: string): string {
  let result = "";
  let length = 0;
  for (const character of line) {
    const size = new TextEncoder().encode(character).length;
    if (length + size > 73) {
      result += "\r\n ";
      length = 1;
    }
    result += character;
    length += size;
  }
  return result;
}

/** An event for a calendar app, with a reminder the day before. */
export function calendarFile(event: SeatLockEvent, details: EventDetails): string {
  const { record, eventId } = event;
  const { location } = details;
  const place =
    details.online && details.place ? `Online: ${details.place}` : placeOf(details);
  const url = link(href.event(eventId));
  const lines = [
    "BEGIN:VCALENDAR",
    "VERSION:2.0",
    "PRODID:-//SeatLock//EN",
    "BEGIN:VEVENT",
    `UID:${eventId}@seatlock`,
    `DTSTAMP:${stamp(Date.now())}`,
    `DTSTART:${stamp(record.eventStart)}`,
    `DTEND:${stamp(record.eventEnd)}`,
    `SUMMARY:${escape(record.name)}`,
    ...(place ? [`LOCATION:${escape(place)}`] : []),
    ...(location && !location.approximate ? [`GEO:${location.lat};${location.lon}`] : []),
    `DESCRIPTION:${escape(`Check in at the door to get your deposit back. Your ticket: ${url}`)}`,
    `URL:${url}`,
    "BEGIN:VALARM",
    "ACTION:DISPLAY",
    `DESCRIPTION:${escape(record.name)}`,
    "TRIGGER:-P1D",
    "END:VALARM",
    "END:VEVENT",
    "END:VCALENDAR",
  ];
  return lines.map(fold).join("\r\n") + "\r\n";
}

/** Save text as a file on the visitor's device. */
export function download(name: string, type: string, text: string): void {
  const url = URL.createObjectURL(new Blob([text], { type }));
  const a = document.createElement("a");
  a.href = url;
  a.download = name;
  a.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export const fileName = (text: string) =>
  text.toLowerCase().replace(/[^a-z0-9]+/g, "-").replace(/^-|-$/g, "") || "event";
