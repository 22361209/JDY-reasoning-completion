// Read the old preference only when this user and account have no new value.
export function readPreference(key: string, previous: string) {
  const current = localStorage.getItem(key);
  if (current !== null || previous === key) return current;
  const prior = localStorage.getItem(previous);
  if (prior !== null) {
    try { localStorage.setItem(key, prior); } catch { /* read-only storage */ }
  }
  return prior;
}

export function resetPreference(key: string, previous: string) {
  localStorage.removeItem(previous);
  localStorage.removeItem(key);
}
