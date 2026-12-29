import crypto from "node:crypto";

const CIPHER_PREFIX = "v1:";
const IV_LENGTH = 12;

function getEncryptionKeyBuffer(): Buffer {
  const raw = process.env.SETTINGS_ENCRYPTION_KEY?.trim();
  if (!raw) {
    throw new Error(
      "SETTINGS_ENCRYPTION_KEY 未配置：请在环境变量中提供 64 位十六进制加密密钥"
    );
  }
  if (!/^[0-9a-fA-F]{64}$/.test(raw)) {
    throw new Error(
      "SETTINGS_ENCRYPTION_KEY 格式不合法：必须为 64 位十六进制字符串（32 字节）"
    );
  }
  return Buffer.from(raw, "hex");
}

export function encryptSecret(plain: string): string {
  const key = getEncryptionKeyBuffer();
  const iv = crypto.randomBytes(IV_LENGTH);
  const cipher = crypto.createCipheriv("aes-256-gcm", key, iv);
  const encrypted = Buffer.concat([
    cipher.update(plain, "utf8"),
    cipher.final(),
  ]);
  const authTag = cipher.getAuthTag();
  return `${CIPHER_PREFIX}${iv.toString("base64")}:${authTag.toString("base64")}:${encrypted.toString("base64")}`;
}

export function decryptSecret(encoded: string): string {
  if (!encoded || !encoded.startsWith(CIPHER_PREFIX)) {
    throw new Error("密文格式无效或版本不受支持");
  }
  const parts = encoded.slice(CIPHER_PREFIX.length).split(":");
  if (parts.length !== 3) {
    throw new Error("密文结构损坏");
  }
  const [ivB64, tagB64, dataB64] = parts;
  const key = getEncryptionKeyBuffer();
  const iv = Buffer.from(ivB64, "base64");
  const authTag = Buffer.from(tagB64, "base64");
  const ciphertext = Buffer.from(dataB64, "base64");

  const decipher = crypto.createDecipheriv("aes-256-gcm", key, iv);
  decipher.setAuthTag(authTag);
  const decrypted = Buffer.concat([
    decipher.update(ciphertext),
    decipher.final(),
  ]);
  return decrypted.toString("utf8");
}

export function maskApiKey(plain: string): string {
  const clean = plain.trim();
  if (!clean) return "";
  if (clean.length < 10) return "****";
  return `${clean.slice(0, 3)}****${clean.slice(-4)}`;
}

/**
 * Validates custom base URLs against SSRF (must be https:// and not loopback/private IP).
 */
export function validateSafeBaseUrl(raw: string): { ok: true; normalized: string } | { ok: false; error: string } {
  const trimmed = raw.trim();
  if (!trimmed) {
    return { ok: true, normalized: "" };
  }

  let parsed: URL;
  try {
    parsed = new URL(trimmed);
  } catch {
    return { ok: false, error: "自定义 Base URL 格式不正确" };
  }

  if (parsed.protocol !== "https:") {
    return { ok: false, error: "自定义 Base URL 必须使用 https:// 协议" };
  }

  const hostname = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, "");

  if (
    hostname === "localhost" ||
    hostname === "0.0.0.0" ||
    hostname === "::1" ||
    hostname === "::" ||
    hostname.endsWith(".localhost") ||
    hostname.endsWith(".local") ||
    hostname.endsWith(".internal")
  ) {
    return { ok: false, error: "自定义 Base URL 不允许指向本机或内网域名" };
  }

  // IPv4 private / loopback / link-local ranges
  const ipv4Match = hostname.match(/^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/);
  if (ipv4Match) {
    const [a, b] = [Number(ipv4Match[1]), Number(ipv4Match[2])];
    if (
      a === 0 ||
      a === 10 ||
      a === 127 ||
      (a === 169 && b === 254) ||
      (a === 172 && b >= 16 && b <= 31) ||
      (a === 192 && b === 168) ||
      (a === 100 && b >= 64 && b <= 127)
    ) {
      return { ok: false, error: "自定义 Base URL 不允许指向私网或保留 IP 地址" };
    }
  }

  // IPv6 private / link-local (fc00::/7, fe80::/10, ::ffff:...)
  if (hostname.includes(":")) {
    if (
      hostname.startsWith("fc") ||
      hostname.startsWith("fd") ||
      hostname.startsWith("fe80") ||
      hostname.startsWith("::ffff:")
    ) {
      return { ok: false, error: "自定义 Base URL 不允许指向 IPv6 内网地址" };
    }
  }

  return { ok: true, normalized: trimmed.replace(/\/+$/, "") };
}
