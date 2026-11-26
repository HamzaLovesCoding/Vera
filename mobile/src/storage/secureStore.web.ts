/**
 * Web preview only: sessionStorage (cleared when the tab closes), never localStorage, matching
 * the dashboard's rule for secret keys. The web build exists for demos and screenshots.
 */
function store(): Storage | null {
  try {
    return typeof window !== 'undefined' && window.sessionStorage ? window.sessionStorage : null;
  } catch {
    return null;
  }
}

const memory = new Map<string, string>();

export async function getItem(key: string): Promise<string | null> {
  const s = store();
  return s ? s.getItem(key) : (memory.get(key) ?? null);
}

export async function setItem(key: string, value: string): Promise<void> {
  const s = store();
  if (s) s.setItem(key, value);
  else memory.set(key, value);
}

export async function removeItem(key: string): Promise<void> {
  const s = store();
  if (s) s.removeItem(key);
  memory.delete(key);
}

export const storageKind = 'session-storage' as const;
