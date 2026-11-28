/** Keep saved source IDs identical on HTTPS, localhost and ordinary LAN origins. */
export async function digestHex(bytes:Uint8Array<ArrayBuffer>):Promise<string> {
  const native=globalThis.crypto?.subtle;
  const digest=native ? new Uint8Array(await native.digest('SHA-256',bytes))
    : (await import('@noble/hashes/sha2.js')).sha256(bytes);
  return Array.from(digest,b=>b.toString(16).padStart(2,'0')).join('');
}
export function reviewId():string {
  return globalThis.crypto.randomUUID?.() ?? 'review-'+Array.from(crypto.getRandomValues(new Uint8Array(16)),b=>b.toString(16).padStart(2,'0')).join('');
}
