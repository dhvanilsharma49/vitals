// Shared helpers for the Google Health API (v4) and Supabase server access.
import { createClient } from 'npm:@supabase/supabase-js@2';
import { isSealed, open, seal, tokenClientId } from './crypto.ts';
import { RECORD_SCOPES } from './records.ts';

export const HEALTH = 'https://health.googleapis.com/v4/users/me/dataTypes';
export const SCOPES = [
  'https://www.googleapis.com/auth/googlehealth.activity_and_fitness.readonly',
  'https://www.googleapis.com/auth/googlehealth.health_metrics_and_measurements.readonly',
  'https://www.googleapis.com/auth/googlehealth.sleep.readonly',
  ...RECORD_SCOPES, // nutrition, ECG results, irregular rhythm alerts. Location (GPS) is deliberately not requested.
];
export const REDIRECT_URI = `${Deno.env.get('SUPABASE_URL')}/functions/v1/google-oauth/callback`;

export function serverKey(): string {
  const legacy = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY');
  if (legacy) return legacy;
  try { return JSON.parse(Deno.env.get('SUPABASE_SECRET_KEYS') ?? '{}').default ?? ''; } catch { return ''; }
}
export const admin = () => createClient(Deno.env.get('SUPABASE_URL')!, serverKey(), { auth: { persistSession: false } });

export const json = (body: unknown, status = 200, extra: Record<string, string> = {}) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', ...CORS, ...extra } });

export const CORS = {
  'access-control-allow-origin': '*',
  'access-control-allow-headers': 'authorization, apikey, content-type, x-client-info, x-ingest-key, x-sync-key',
  'access-control-allow-methods': 'GET, POST, OPTIONS',
};

export function safeEqual(a: string, b: string) {
  const x = new TextEncoder().encode(a), y = new TextEncoder().encode(b);
  if (x.length !== y.length || x.length === 0) return false;
  let d = 0;
  for (let i = 0; i < x.length; i++) d |= x[i] ^ y[i];
  return d === 0;
}

/** The signed-in dashboard user behind a request's Authorization header, or null. */
export async function userFromRequest(req: Request): Promise<string | null> {
  const token = (req.headers.get('authorization') ?? '').replace(/^Bearer\s+/i, '');
  if (!token || token.startsWith('sb_')) return null;
  const { data, error } = await admin().auth.getUser(token);
  if (error || !data.user) return null;
  // Connector sign-ins (Claude) are for reading through the connector only, never for account actions.
  return tokenClientId(token) ? null : data.user.id;
}

export function tokenKey(): string {
  const k = Deno.env.get('TOKEN_KEY');
  if (!k) throw new Error('TOKEN_KEY is not set');
  return k;
}
/** Decrypt a stored refresh token. A token saved before encryption was added is encrypted in place the first time it is used. */
export async function storedRefreshToken(db: ReturnType<typeof admin>, user: string, stored: string): Promise<string> {
  if (isSealed(stored)) return open(stored, user, tokenKey());
  const { error } = await db.from('google_connections').update({ refresh_token: await seal(stored, user, tokenKey()) }).eq('user_id', user).eq('refresh_token', stored);
  if (error) throw new Error('Could not encrypt the stored Google token');
  return stored;
}

export class ReconnectRequired extends Error {}

/** Exchange a refresh token for a short-lived access token. */
export async function accessToken(refreshToken: string): Promise<string> {
  const res = await fetch('https://oauth2.googleapis.com/token', {
    method: 'POST',
    headers: { 'content-type': 'application/x-www-form-urlencoded' },
    body: new URLSearchParams({
      client_id: Deno.env.get('GOOGLE_CLIENT_ID')!,
      client_secret: Deno.env.get('GOOGLE_CLIENT_SECRET')!,
      refresh_token: refreshToken,
      grant_type: 'refresh_token',
    }),
  });
  const body = await res.json().catch(() => ({}));
  if (body.error === 'invalid_grant') throw new ReconnectRequired('Google connection expired or was revoked');
  if (!res.ok || !body.access_token) throw new Error(`Token refresh failed: ${body.error ?? res.status}`);
  return body.access_token;
}

/** GET/POST against the Health API with retries for 429/5xx (exponential backoff + jitter). */
export async function healthFetch(token: string, url: string, init: RequestInit = {}): Promise<any> {
  for (let attempt = 0; ; attempt++) {
    const res = await fetch(url, {
      ...init,
      headers: { authorization: `Bearer ${token}`, accept: 'application/json', ...(init.body ? { 'content-type': 'application/json' } : {}) },
    });
    if (res.ok) return res.json();
    const retryable = [429, 500, 503, 504].includes(res.status);
    if (!retryable || attempt >= 4) {
      const text = await res.text();
      const err = new Error(`Health API ${res.status}: ${text.slice(0, 300)}`) as Error & { status: number };
      err.status = res.status;
      if (res.status === 401) throw new ReconnectRequired('Google rejected the access token');
      throw err;
    }
    await new Promise(r => setTimeout(r, 500 * 2 ** attempt + Math.random() * 400));
  }
}

/** Follow nextPageToken until done. `build` makes the URL for a given page token. */
export async function allPages(token: string, build: (pageToken?: string) => string, key = 'dataPoints'): Promise<any[]> {
  const out: any[] = [];
  let page: string | undefined;
  do {
    const body = await healthFetch(token, build(page));
    out.push(...(body[key] ?? []));
    page = body.nextPageToken || undefined;
  } while (page);
  return out;
}
