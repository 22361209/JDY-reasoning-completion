// Client request and row identifiers only. Never use the last fallback for secrets.
export function clientUuid(): string {
  const browserCrypto = globalThis.crypto;
  if (browserCrypto?.randomUUID) return browserCrypto.randomUUID();
  const bytes = new Uint8Array(16);
  if (browserCrypto?.getRandomValues) {
    browserCrypto.getRandomValues(bytes);
  } else {
    let time = Date.now();
    for (let i = 0; i < bytes.length; i++) {
      bytes[i] = time ^ Math.floor(Math.random() * 256);
      time = Math.floor(time / 256);
    }
  }
  bytes[6] = (bytes[6] & 15) | 64;
  bytes[8] = (bytes[8] & 63) | 128;
  return Array.from(bytes, (b, i) => ([4, 6, 8, 10].includes(i) ? "-" : "") + b.toString(16).padStart(2, "0")).join("");
}
