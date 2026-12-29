// Remembers that this browser has a session, so a later 401 means "expired", not "never logged in". The
// session itself is the HttpOnly cookie, which no script can read (SDD 6.1.2); this mark holds only the
// account's ID. On the real API it survives a reload and is shared by the tabs, like the cookie. The demo
// keeps it in memory: there a reload ends the session.

const STORED_AS = 'vz:signed-in';
const shared = import.meta.env.VITE_USE_MOCKS !== 'true';
let memory: string | null = null;

export function sessionMark(): string | null {
  if (!shared) return memory;
  try {
    return localStorage.getItem(STORED_AS);
  } catch {
    return memory; // storage switched off in the browser
  }
}

export function setSessionMark(userId: string | null): void {
  memory = userId;
  if (!shared) return;
  try {
    if (userId === null) localStorage.removeItem(STORED_AS);
    else if (localStorage.getItem(STORED_AS) !== userId) localStorage.setItem(STORED_AS, userId);
  } catch {
    // memory only
  }
}

/** Calls back when another tab logged in as someone else, or logged out. */
export function onOtherTabSession(changed: () => void): void {
  window.addEventListener('storage', (e) => {
    if (e.key === STORED_AS && e.newValue !== memory) changed();
  });
}
