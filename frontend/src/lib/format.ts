/** "ADA" on mainnet, "tADA" on preprod / preview / devnet. */
export const adaUnit = __CHAIN__.network === "mainnet" ? "ADA" : "tADA";

/** "10 ADA" on mainnet, "10 tADA" on testnets. */
export function ada(lovelace: bigint): string {
  const whole = (lovelace / 1_000_000n).toLocaleString();
  const rest = (lovelace % 1_000_000n).toString().padStart(6, "0").replace(/0+$/, "");
  return `${whole}${rest && `.${rest}`} ${adaUnit}`;
}

/** An amount in ADA as typed, in lovelace. Null if it is not one. */
export function parseAda(text: string): bigint | null {
  const match = /^(\d{1,11})(?:\.(\d{0,6}))?$/.exec(text.trim());
  if (!match) return null;
  return BigInt(match[1]!) * 1_000_000n + BigInt((match[2] ?? "").padEnd(6, "0"));
}

const dateFormat = new Intl.DateTimeFormat(undefined, {
  weekday: "short",
  day: "numeric",
  month: "short",
  year: "numeric",
});
const timeFormat = new Intl.DateTimeFormat(undefined, { hour: "numeric", minute: "2-digit" });

export const day = (ms: number) => dateFormat.format(ms);
export const clock = (ms: number) => timeFormat.format(ms);
export const moment = (ms: number) => `${day(ms)}, ${clock(ms)}`;

/** "Sat 13 Dec 2026, 14:00 to 17:00" */
export function span(start: number, end: number): string {
  return day(start) === day(end)
    ? `${moment(start)} to ${clock(end)}`
    : `${moment(start)} to ${moment(end)}`;
}

/** "3 days", "1 hour", "45 seconds" */
export function duration(ms: number): string {
  const units: [number, string][] = [
    [86_400_000, "day"],
    [3_600_000, "hour"],
    [60_000, "minute"],
    [1000, "second"],
  ];
  const [size, name] = units.find(([unit]) => ms >= unit) ?? units[3]!;
  const count = Math.round(ms / size);
  return `${count} ${name}${count === 1 ? "" : "s"}`;
}

/** "14 Dec" and "14:00", for tight spaces. */
export const shortDay = (ms: number) =>
  new Intl.DateTimeFormat(undefined, { weekday: "short", day: "numeric", month: "short" }).format(ms);

/** "Tomorrow", "In 3 days", or the date. */
export function soon(ms: number, now: number): string {
  const midnight = (time: number) => new Date(time).setHours(0, 0, 0, 0);
  const days = Math.round((midnight(ms) - midnight(now)) / 86_400_000);
  if (days === 0) return "Today";
  if (days === 1) return "Tomorrow";
  return shortDay(ms);
}

export const plural = (count: number, one: string, many = `${one}s`) =>
  `${count.toLocaleString()} ${count === 1 ? one : many}`;

export const percent = (bps: number) => `${bps / 100}%`;

export const shorten = (text: string) =>
  text.length > 20 ? `${text.slice(0, 12)}…${text.slice(-6)}` : text;

/** A time for a datetime-local input, in the viewer's time zone. */
export function toInput(ms: number): string {
  if (!Number.isFinite(ms)) return "";
  const date = new Date(ms);
  return new Date(ms - date.getTimezoneOffset() * 60_000).toISOString().slice(0, 16);
}
