// What a field lets someone type. Each takes what would be in the box and what
// is in it now, and gives what it should hold.

export type Guard = (next: string, current: string) => string;

/** Whole numbers: "1,000" is fine, letters are refused. */
export const wholeNumber =
  (digits = 6): Guard =>
  (next, current) => {
    const number = next.replace(/[\s,]/g, "").replace(/^0+(?=\d)/, "");
    return /^\d*$/.test(number) && number.length <= digits ? number : current;
  };

/** Amounts, with a point or a comma: "2.5". Anything else is refused. */
export const decimal =
  (decimals = 6, digits = 9): Guard =>
  (next, current) => {
    const number = next.replace(",", ".").replace(/\s/g, "").replace(/^\./, "0.").replace(/^0+(?=\d)/, "");
    return new RegExp(`^(\\d{1,${digits}}(\\.\\d{0,${decimals}})?)?$`).test(number) ? number : current;
  };

export const bytesIn = (text: string) => new TextEncoder().encode(text).length;

/** The start of a text, up to a size in bytes. */
function start(text: string, limit: number): string {
  let kept = "";
  let size = 0;
  for (const character of text) {
    size += bytesIn(character);
    if (size > limit) break;
    kept += character;
  }
  return kept;
}

/** Text up to a size, in bytes of UTF-8, without control characters. */
export const text =
  (limit: number, { lines = false } = {}): Guard =>
  (next, current) => {
    const clean = next.replace(lines ? /(?!\n)[\p{Cc}\p{Zl}\p{Zp}]/gu : /[\p{Cc}\p{Zl}\p{Zp}]/gu, "");
    if (bytesIn(clean) <= limit) return clean;
    // Cut what was just added, not the end of what was there.
    const now = [...current];
    const then = [...clean];
    let before = 0;
    while (before < now.length && now[before] === then[before]) before++;
    let after = 0;
    while (
      after < now.length - before &&
      after < then.length - before &&
      now[now.length - 1 - after] === then[then.length - 1 - after]
    ) {
      after++;
    }
    const head = then.slice(0, before).join("");
    const tail = then.slice(then.length - after).join("");
    const added = then.slice(before, then.length - after).join("");
    const room = limit - bytesIn(head) - bytesIn(tail);
    return room < 0 ? start(clean, limit) : head + start(added, room) + tail;
  };

/** Web addresses: no spaces. */
export const webAddress =
  (limit: number): Guard =>
  (next, current) =>
    text(limit)(next.replace(/\s/g, ""), current);
