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

/** Something being typed, kept until this tab closes. */
export function draftOf<T>(key: string) {
  const name = `${PREFIX}${key}`;
  return {
    get(): T | null {
      try {
        return JSON.parse(sessionStorage.getItem(name) ?? "null") as T | null;
      } catch {
        return null;
      }
    },
    set(value: T): void {
      try {
        sessionStorage.setItem(name, JSON.stringify(value));
      } catch {
        // Not remembered.
      }
    },
    remove(): void {
      try {
        sessionStorage.removeItem(name);
      } catch {
        // Nothing was stored.
      }
    },
  };
}
