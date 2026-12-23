// Encrypts Google refresh tokens before they are stored. No imports, so it can be tested anywhere.
// The key (TOKEN_KEY, 32 random bytes in base64) lives only in the function secrets, never in the database,
// so a copy of the database alone is not enough to use a token.
const PREFIX = 'v1.';
const b64 = (b: Uint8Array) => btoa(String.fromCharCode(...b));
const unb64 = (s: string) => Uint8Array.from(atob(s), c => c.charCodeAt(0));

async function importKey(key: string) {
  let raw: Uint8Array<ArrayBuffer>;
  try { raw = unb64(key.trim()); } catch { throw new Error('TOKEN_KEY is not valid base64'); }
  if (raw.length !== 32) throw new Error('TOKEN_KEY must be 32 random bytes in base64');
  return crypto.subtle.importKey('raw', raw, 'AES-GCM', false, ['encrypt', 'decrypt']);
}
export const isSealed = (s: string) => s.startsWith(PREFIX);

/** `owner` is bound into the encryption: a token copied onto another user's row will not decrypt. */
export async function seal(plain: string, owner: string, key: string): Promise<string> {
  const iv = crypto.getRandomValues(new Uint8Array(12));
  const ct = await crypto.subtle.encrypt({ name: 'AES-GCM', iv, additionalData: new TextEncoder().encode(owner) }, await importKey(key), new TextEncoder().encode(plain));
  return `${PREFIX}${b64(iv)}.${b64(new Uint8Array(ct))}`;
}
export async function open(sealed: string, owner: string, key: string): Promise<string> {
  const [, iv, ct] = sealed.split('.');
  if (!isSealed(sealed) || !iv || !ct) throw new Error('Stored token is not encrypted');
  const plain = await crypto.subtle.decrypt({ name: 'AES-GCM', iv: unb64(iv), additionalData: new TextEncoder().encode(owner) }, await importKey(key), unb64(ct));
  return new TextDecoder().decode(plain);
}

export const randomToken = (bytes = 32) => Array.from(crypto.getRandomValues(new Uint8Array(bytes)), b => b.toString(16).padStart(2, '0')).join('');
/** PKCE S256 challenge for a verifier. */
export async function challenge(verifier: string) {
  const h = new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(verifier)));
  return b64(h).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}
/** The OAuth client a Supabase token was issued to; null for a normal dashboard sign-in. Only read this AFTER the token is verified. */
export function tokenClientId(jwt: string): string | null {
  const part = jwt.split('.')[1] ?? '';
  const claims = JSON.parse(atob(part.replace(/-/g, '+').replace(/_/g, '/')));
  return claims.client_id ? String(claims.client_id) : null;
}
