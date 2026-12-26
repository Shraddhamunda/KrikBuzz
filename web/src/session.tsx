import { createContext, useCallback, useContext, useMemo, useRef, useState, type ReactNode } from 'react';
import { ApiError, type Session } from './api';
import { LoginDialog } from './LoginDialog';

const KEY = 'krikbuzz-session';

function load(): Session | null {
  try {
    return JSON.parse(localStorage.getItem(KEY) ?? 'null') as Session | null;
  } catch {
    return null;
  }
}
function store(session: Session | null): void {
  try {
    if (session) localStorage.setItem(KEY, JSON.stringify(session));
    else localStorage.removeItem(KEY);
  } catch {
    // Storage can be blocked. The login still works until the page closes.
  }
}

interface SessionContext {
  session: Session | null;
  openLogin(): void;
  logOut(): void;
  /**
   * Runs an action that needs a login. If nobody is logged in it asks first, then
   * carries on, so a fan does not have to repeat the tap or retype the message.
   */
  withLogin<T>(action: (session: Session) => Promise<T>): Promise<T | undefined>;
}

const Context = createContext<SessionContext | null>(null);

export function SessionProvider({ children }: { children: ReactNode }) {
  const [session, setSession] = useState(load);
  const [asking, setAsking] = useState(false);
  const waiting = useRef<((session: Session | null) => void) | null>(null);

  const change = useCallback((next: Session | null) => {
    store(next);
    setSession(next);
  }, []);

  const finish = useCallback(
    (next: Session | null) => {
      if (next) change(next);
      setAsking(false);
      waiting.current?.(next);
      waiting.current = null;
    },
    [change],
  );

  const value = useMemo<SessionContext>(
    () => ({
      session,
      openLogin: () => setAsking(true),
      logOut: () => change(null),
      async withLogin(action) {
        const active =
          session ??
          (await new Promise<Session | null>((resolve) => {
            waiting.current?.(null);
            waiting.current = resolve;
            setAsking(true);
          }));
        if (!active) return undefined;
        try {
          return await action(active);
        } catch (error) {
          if (error instanceof ApiError && error.status === 401) {
            change(null);
            throw new ApiError(401, 'Your login has expired. Log in again to continue.');
          }
          throw error;
        }
      },
    }),
    [session, change],
  );

  return (
    <Context value={value}>
      {children}
      {asking && <LoginDialog onDone={finish} />}
    </Context>
  );
}

export function useSession(): SessionContext {
  const value = useContext(Context);
  if (!value) throw new Error('useSession needs SessionProvider');
  return value;
}
