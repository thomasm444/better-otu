import "server-only";

import crypto from "node:crypto";

const TTL_SECONDS = 60 * 60 * 24 * 365; // 1 year

function calendarSecret(): string {
  const secret = process.env.SUPABASE_SERVICE_KEY;
  if (!secret) {
    throw new Error("SUPABASE_SERVICE_KEY is required to sign calendar tokens");
  }
  return secret;
}

function mac(userId: string, expiresAt: number): string {
  return crypto
    .createHmac("sha256", calendarSecret())
    .update(`${userId}.${expiresAt}`)
    .digest("hex")
    .slice(0, 32);
}

export function createCalendarToken(userId: string): {
  token: string;
  expiresAt: number;
} {
  const expiresAt = Math.floor(Date.now() / 1000) + TTL_SECONDS;
  return { token: `${expiresAt}.${mac(userId, expiresAt)}`, expiresAt };
}

export function verifyCalendarToken(userId: string, token: string): boolean {
  if (!token) return false;
  const dot = token.indexOf(".");
  if (dot <= 0) return false;
  const expiresAt = Number(token.slice(0, dot));
  const provided = token.slice(dot + 1);
  if (!Number.isInteger(expiresAt)) return false;
  if (expiresAt * 1000 <= Date.now()) return false;

  const expected = Buffer.from(mac(userId, expiresAt), "utf8");
  const providedBuf = Buffer.from(provided, "utf8");
  if (expected.length !== providedBuf.length) return false;
  return crypto.timingSafeEqual(expected, providedBuf);
}
