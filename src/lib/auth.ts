export const AUTH_COOKIE_NAME = "relay_session";
export const AUTH_COOKIE_MAX_AGE = 60 * 60 * 24 * 30; // 30 days

const encoder = new TextEncoder();

function toHex(buffer: ArrayBuffer): string {
  return Array.from(new Uint8Array(buffer))
    .map((b) => b.toString(16).padStart(2, "0"))
    .join("");
}

function timingSafeEqual(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let diff = 0;
  for (let i = 0; i < a.length; i++) {
    diff |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return diff === 0;
}

async function hmacSign(payload: string, secret: string): Promise<string> {
  const key = await crypto.subtle.importKey(
    "raw",
    encoder.encode(secret),
    { name: "HMAC", hash: "SHA-256" },
    false,
    ["sign"]
  );
  const sig = await crypto.subtle.sign("HMAC", key, encoder.encode(payload));
  return toHex(sig);
}

export function getAuthSecret(): string {
  return (
    process.env.AUTH_COOKIE_SECRET ||
    "relay-default-dev-secret-change-in-production"
  );
}

export async function createSessionToken(): Promise<string> {
  const exp = Math.floor(Date.now() / 1000) + AUTH_COOKIE_MAX_AGE;
  const payload = `relay:${exp}`;
  const sig = await hmacSign(payload, getAuthSecret());
  return `${payload}.${sig}`;
}

export async function verifySessionToken(
  token: string | undefined | null
): Promise<boolean> {
  if (!token) return false;
  const dotIdx = token.lastIndexOf(".");
  if (dotIdx <= 0) return false;

  const payload = token.slice(0, dotIdx);
  const sig = token.slice(dotIdx + 1);

  if (!payload.startsWith("relay:")) return false;
  const exp = Number(payload.slice("relay:".length));
  if (!Number.isFinite(exp) || exp < Math.floor(Date.now() / 1000)) {
    return false;
  }

  const expectedSig = await hmacSign(payload, getAuthSecret());
  return timingSafeEqual(sig, expectedSig);
}

export function verifyAccessPin(inputPin: string): boolean {
  const configuredPin = process.env.ACCESS_PIN;
  if (!configuredPin) {
    throw new Error("ACCESS_PIN 未配置：请在 .env.local 中设置 ACCESS_PIN");
  }
  return timingSafeEqual(inputPin.trim(), configuredPin.trim());
}
