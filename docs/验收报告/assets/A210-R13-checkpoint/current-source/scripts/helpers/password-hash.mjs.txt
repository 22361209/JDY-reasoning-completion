import { pbkdf2Sync, randomBytes } from "node:crypto";

export const disabledPasswordHash = "{disabled}";

// Same immutable v1 wire format as PasswordHashService; fixture credentials only.
export function encodePassword(password) {
  if (typeof password !== "string" || !password.trim() || password.length > 1024) {
    throw new Error("invalid fixture password input");
  }
  const salt = randomBytes(16);
  const hash = pbkdf2Sync(password, salt, 600_000, 32, "sha256");
  return `{pbkdf2-sha256-v1}${Buffer.concat([salt, hash]).toString("hex")}`;
}
