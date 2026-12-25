// Read the old preference only when this user and account have no new value.
export function readPreference(key: string, previous: string) {
  try {
    const current = localStorage.getItem(key);
    if (current !== null || previous === key) return current;
    const prior = localStorage.getItem(previous);
    if (prior !== null) {
      try {
        localStorage.setItem(key, prior);
        localStorage.removeItem(previous);
      } catch { /* A failed write leaves the old preference available. */ }
    }
    return prior;
  } catch { return null; }
}

export function resetPreference(key: string, previous: string) {
  for (const name of new Set([previous, key])) {
    try { localStorage.removeItem(name); } catch { /* session only */ }
  }
}
