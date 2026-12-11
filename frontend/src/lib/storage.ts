// Browser storage, which can be missing or refuse to be used.

const PREFIX = "seatlock:";

export const storage = {
  get(key: string): string | null {
    try {
      return localStorage.getItem(PREFIX + key);
    } catch {
      return null;
    }
  },
  set(key: string, value: string): void {
    try {
      localStorage.setItem(PREFIX + key, value);
    } catch {
      // Not remembered. Everything still works until the page closes.
    }
  },
  remove(key: string): void {
    try {
      localStorage.removeItem(PREFIX + key);
    } catch {
      // Nothing was stored.
    }
  },
};

/** The door scanner's secret key for an event, on devices that have it. */
export const doorKeys = {
  get: (eventId: string) => storage.get(`door:${eventId}`),
  set: (eventId: string, key: string) => storage.set(`door:${eventId}`, key),
};
