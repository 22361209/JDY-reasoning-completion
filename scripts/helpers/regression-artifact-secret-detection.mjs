export function regressionArtifactPayloadContainsSecret(payload, { password, exactSecrets = [] } = {}) {
  const content = Buffer.isBuffer(payload) ? payload : Buffer.from(String(payload ?? ""));
  const needles = unique([password, ...exactSecrets].flatMap(secretVariants)).map((value) => Buffer.from(value));
  if (needles.some((needle) => needle.length > 0 && content.includes(needle))) return true;
  const text = content.toString("utf8");
  return /(?:^|[\s"'])SESSION=[A-Za-z0-9%+/_=-]{16,}/m.test(text)
    || /[A-Za-z0-9:_-]+:sessions:(?:expires:)?[A-Za-z0-9%+/_=-]{16,}/i.test(text)
    || /[A-Za-z0-9:_-]+:expirations:\d{6,}/i.test(text)
    || /(?:sessionCookie|sessionToken|activeSessionToken|scopeToken)["']?\s*[:=]\s*["']?[A-Za-z0-9%+/_=-]{16,}/i.test(text)
    || /(?:Set-Cookie|Cookie)\s*:\s*[^\r\n]*SESSION=[A-Za-z0-9%+/_=-]{16,}/i.test(text);
}

export function secretVariants(secret) {
  if (!secret) return [];
  return unique([
    secret,
    Buffer.from(secret).toString("base64"),
    Buffer.from(secret).toString("base64url"),
    encodeURIComponent(secret)
  ]).filter((value) => value.length >= 8);
}

function unique(values) {
  return [...new Set(values)];
}
