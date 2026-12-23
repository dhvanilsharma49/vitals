// The Google connect flow, without any database or network code so it can be tested. index.ts wires it up.
//
// Why "finish" exists: Google sends the browser back to us with a one-time code. If the server stored the
// connection right there, someone could start a connect on THEIR account, send you the Google link, and your
// health data would flow into their dashboard. So the callback only hands the code back to the dashboard, and the
// connection is saved only when the SAME signed-in user who started it finishes it.
import { challenge, randomToken } from '../_shared/crypto.ts';

export const STATE_TTL_MS = 15 * 60 * 1000;
export type State = { user_id: string; created_at: string; code_verifier: string | null };
export interface Deps {
  dashboard: string; clientId: string; redirectUri: string; scopes: string[]; cors: Record<string, string>;
  user(req: Request): Promise<string | null>;
  saveState(s: { state: string; user_id: string; code_verifier: string }): Promise<void>;
  /** Delete and return the state, only if it belongs to this user. */
  takeState(state: string, user: string): Promise<State | null>;
  exchange(code: string, verifier: string): Promise<{ refresh_token: string; scope: string; expires_in: number | null } | null>;
  saveConnection(user: string, c: { refresh_token: string; scope: string; expires_in: number | null }): Promise<void>;
  startSync(): void;
  disconnect(user: string): Promise<void>;
}

export async function handleOauth(req: Request, d: Deps): Promise<Response> {
  const json = (body: unknown, status = 200) => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json', 'cache-control': 'no-store', ...d.cors } });
  if (req.method === 'OPTIONS') return new Response(null, { headers: d.cors });
  const url = new URL(req.url);

  if (req.method === 'GET' && url.pathname.endsWith('/callback')) {
    const q = url.searchParams, out = new URLSearchParams();
    if (q.get('error')) out.set('google', /^[a-z_]{1,40}$/.test(q.get('error')!) ? q.get('error')! : 'failed');
    else if (!q.get('code') || !q.get('state')) out.set('google', 'failed');
    // In the #fragment, which browsers do not send to web servers. The dashboard removes it from the address at once.
    else { out.set('google', 'finish'); out.set('code', q.get('code')!); out.set('state', q.get('state')!); }
    return new Response(null, { status: 302, headers: { location: `${d.dashboard}#/overview?${out}`, 'cache-control': 'no-store', 'referrer-policy': 'no-referrer' } });
  }

  if (req.method !== 'POST') return json({ error: 'Not found' }, 404);
  const user = await d.user(req);
  if (!user) return json({ error: 'Sign in first' }, 401);
  const body = await req.json().catch(() => ({}));

  if (body?.action === 'start') {
    const state = randomToken(24), verifier = randomToken(32);
    await d.saveState({ state, user_id: user, code_verifier: verifier });
    const auth = new URL('https://accounts.google.com/o/oauth2/v2/auth');
    auth.search = new URLSearchParams({
      client_id: d.clientId, redirect_uri: d.redirectUri, response_type: 'code', access_type: 'offline',
      prompt: 'consent', // needed to receive a refresh token on every (re)connect
      scope: d.scopes.join(' '), state, code_challenge: await challenge(verifier), code_challenge_method: 'S256',
    }).toString();
    return json({ url: auth.toString() });
  }

  if (body?.action === 'finish') {
    if (typeof body.state !== 'string' || typeof body.code !== 'string') return json({ status: 'failed' }, 400);
    const s = await d.takeState(body.state, user);
    if (!s || s.user_id !== user || !s.code_verifier || !(Date.now() - Date.parse(s.created_at) <= STATE_TTL_MS)) return json({ status: 'expired' }, 403);
    const tok = await d.exchange(body.code, s.code_verifier);
    if (!tok) return json({ status: 'failed' }, 502);
    await d.saveConnection(user, tok);
    d.startSync();
    const granted = tok.scope.split(' ');
    return json({ status: d.scopes.every(x => granted.includes(x)) ? 'connected' : 'partial' });
  }

  if (body?.action === 'disconnect') { await d.disconnect(user); return json({ ok: true }); }
  return json({ error: 'Unknown action' }, 400);
}
