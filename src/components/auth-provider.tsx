"use client";

import type { AuthChangeEvent, User } from "@supabase/supabase-js";
import {
  createContext,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from "react";

import { createClient } from "@/lib/supabase/client";

type AuthContextValue = {
  user: User | null;
  authReady: boolean;
  lastEvent: AuthChangeEvent | null;
};

const AuthContext = createContext<AuthContextValue>({
  user: null,
  authReady: false,
  lastEvent: null,
});

function isSameUser(a: User | null, b: User | null): boolean {
  if (a === b) return true;
  if (!a || !b) return false;
  return (
    a.id === b.id &&
    a.email === b.email &&
    a.updated_at === b.updated_at &&
    a.user_metadata?.full_name === b.user_metadata?.full_name &&
    a.user_metadata?.name === b.user_metadata?.name
  );
}

/**
 * Single root-level Supabase auth listener shared across nav and pages.
 * Uses `onAuthStateChange` (which emits `INITIAL_SESSION` from the local
 * session cookie without firing redundant `/auth/v1/user` requests per
 * component) and stabilizes the `user` object reference across token refreshes.
 */
export function AuthProvider({ children }: { children: ReactNode }) {
  const [user, setUser] = useState<User | null>(null);
  const [authReady, setAuthReady] = useState(false);
  const [lastEvent, setLastEvent] = useState<AuthChangeEvent | null>(null);

  useEffect(() => {
    const supabase = createClient();
    let active = true;

    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((event, session) => {
      if (!active) return;
      const nextUser = session?.user ?? null;
      setUser((prev) => (isSameUser(prev, nextUser) ? prev : nextUser));
      setLastEvent(event);
      setAuthReady(true);
    });

    return () => {
      active = false;
      subscription.unsubscribe();
    };
  }, []);

  const value = useMemo(
    () => ({ user, authReady, lastEvent }),
    [user, authReady, lastEvent],
  );

  return <AuthContext.Provider value={value}>{children}</AuthContext.Provider>;
}

export function useAuth(): AuthContextValue {
  return useContext(AuthContext);
}
