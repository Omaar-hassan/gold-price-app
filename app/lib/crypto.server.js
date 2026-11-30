// Encrypts secrets (store API keys) before they go into the database, with
// AES-256-GCM and a key from the ENCRYPTION_KEY environment variable. Without that
// variable the app refuses to save secrets rather than storing them in plain text.
import {
  createCipheriv,
  createDecipheriv,
  createHash,
  randomBytes,
} from "node:crypto";

function key() {
  const raw = process.env.ENCRYPTION_KEY || "";
  if (raw.length < 16)
    throw new Error(
      "ENCRYPTION_KEY is not set on the server, so the key can't be stored safely.",
    );
  return createHash("sha256").update(raw).digest(); // 32 bytes from any long string
}

export const canEncrypt = () => (process.env.ENCRYPTION_KEY || "").length >= 16;

/** "v1:<iv>:<tag>:<data>" (base64 parts). */
export function encrypt(text) {
  const iv = randomBytes(12);
  const cipher = createCipheriv("aes-256-gcm", key(), iv);
  const data = Buffer.concat([
    cipher.update(String(text), "utf8"),
    cipher.final(),
  ]);
  return ["v1", iv, cipher.getAuthTag(), data]
    .map((p) => (typeof p === "string" ? p : p.toString("base64")))
    .join(":");
}

export function decrypt(value) {
  const [version, iv, tag, data] = String(value).split(":");
  if (version !== "v1") throw new Error("Unknown secret format.");
  const decipher = createDecipheriv(
    "aes-256-gcm",
    key(),
    Buffer.from(iv, "base64"),
  );
  decipher.setAuthTag(Buffer.from(tag, "base64"));
  return Buffer.concat([
    decipher.update(Buffer.from(data, "base64")),
    decipher.final(),
  ]).toString("utf8");
}
