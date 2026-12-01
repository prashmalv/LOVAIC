"use client";
import { API_BASE, Portal } from "./config";

// Console sign-in. Credentials are checked by the backend (/api/auth/login,
// salted PBKDF2 hashes); the browser keeps the signed token + chosen portal.
const KEY = "lovaic.session";

export interface Session {
  portal: Portal;
  org: string;
  user: string;
  email: string;
  token: string;
  exp: number; // unix seconds
}

export interface LoginResult {
  ok: boolean;
  error?: string;
  token?: string;
  email?: string;
  name?: string;
  role?: string;
  exp?: number;
}

export async function authenticate(email: string, password: string): Promise<LoginResult> {
  try {
    const res = await fetch(`${API_BASE}/api/auth/login`, {
      method: "POST",
      headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ email, password }),
    });
    if (!res.ok) return { ok: false, error: `Sign-in service error (${res.status}).` };
    return res.json();
  } catch {
    return { ok: false, error: "Sign-in service unreachable — is the backend running?" };
  }
}

export async function verifyToken(token: string): Promise<boolean> {
  try {
    const res = await fetch(`${API_BASE}/api/auth/verify?token=${encodeURIComponent(token)}`);
    if (!res.ok) return true; // service hiccup → don't log people out
    return Boolean((await res.json()).ok);
  } catch {
    return true;
  }
}

export function signIn(session: Session) {
  if (typeof window !== "undefined") localStorage.setItem(KEY, JSON.stringify(session));
}

/** The stored session, or null if missing, from the old password-less login, or expired. */
export function getSession(): Session | null {
  if (typeof window === "undefined") return null;
  try {
    const raw = localStorage.getItem(KEY);
    if (!raw) return null;
    const s = JSON.parse(raw) as Session;
    if (!s.token || !s.exp || s.exp * 1000 < Date.now()) return null;
    return s;
  } catch {
    return null;
  }
}

export function signOut() {
  if (typeof window !== "undefined") localStorage.removeItem(KEY);
}
