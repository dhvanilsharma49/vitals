// Connect a Google account (Fitbit Air data) to the signed-in dashboard user.
//
//  POST /google-oauth            {action:"start"} with the user's Supabase session → { url } to open
//  GET  /google-oauth/callback   Google redirects here; stores the refresh token and returns to the dashboard
//  POST /google-oauth            {action:"disconnect"} → removes the stored connection
//
// Secrets: GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET, DASHBOARD_URL (where to send the user afterwards).
import { admin, CORS, json, REDIRECT_URI, SCOPES, userFromRequest } from '../_shared/google.ts';

const STATE_TTL_MS = 15 * 60 * 1000;
const dashboard = () => Deno.env.get('DASHBOARD_URL') || 'http://127.0.0.1:8787/';
const back = (status: string) => Response.redirect(`${dashboard()}#/overview?google=${encodeURIComponent(status)}`, 302);

Deno.serve(async (req) => {
  if (req.method === 'OPTIONS') return new Response(null, { headers: CORS });
  const url = new URL(req.url);
  const db = admin();

  if (req.method === 'GET' && url.pathname.endsWith('/callback')) {
    const state = url.searchParams.get('state') ?? '';
    const code = url.searchParams.get('code');
    if (url.searchParams.get('error')) {
      console.log('callback: google returned error', url.searchParams.get('error'));
      return back(url.searchParams.get('error')!);
    }
    // The state must be one we issued, unused, and recent.
    const { data: row, error: stErr } = await db.from('oauth_states').delete().eq('state', state).select().maybeSingle();
    if (stErr) console.error('callback: state lookup failed', stErr.message);
    if (!row || !code || Date.now() - Date.parse(row.created_at) > STATE_TTL_MS) {
      console.log('callback: rejected', { stateFound: !!row, hasCode: !!code, ageMs: row ? Date.now() - Date.parse(row.created_at) : null });
      return back('expired');
    }

    const res = await fetch('https://oauth2.googleapis.com/token', {
      method: 'POST',
      headers: { 'content-type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({
        code,
        client_id: Deno.env.get('GOOGLE_CLIENT_ID')!,
        client_secret: Deno.env.get('GOOGLE_CLIENT_SECRET')!,
        redirect_uri: REDIRECT_URI,
        grant_type: 'authorization_code',
      }),
    });
    const tok = await res.json().catch(() => ({}));
    if (!res.ok || !tok.refresh_token) {
      console.error('token exchange failed', tok.error, tok.error_description);
      return back('failed');
    }
    const granted: string = tok.scope ?? '';
    console.log('callback: token exchange ok', { hasRefresh: !!tok.refresh_token, scopes: granted.split(' ').length, refreshExpiresIn: tok.refresh_token_expires_in ?? 'none' });
    const { error } = await db.from('google_connections').upsert({
      user_id: row.user_id, refresh_token: tok.refresh_token, scopes: granted,
      connected_at: new Date().toISOString(), last_error: null,
      // Present only when the token expires (Testing mode); null means it doesn't.
      expiry_known: true,
      refresh_expires_at: tok.refresh_token_expires_in ? new Date(Date.now() + tok.refresh_token_expires_in * 1000).toISOString() : null,
    });
    if (error) { console.error(error); return back('failed'); }

    // Start the first import in the background; the dashboard updates live as rows arrive.
    const kick = fetch(`${Deno.env.get('SUPABASE_URL')}/functions/v1/google-sync`, {
      method: 'POST', headers: { 'x-ingest-key': Deno.env.get('INGEST_KEY') ?? '', 'content-type': 'application/json' }, body: '{}',
    }).catch(e => console.error('initial sync', e));
    // @ts-ignore EdgeRuntime is provided by Supabase
    globalThis.EdgeRuntime?.waitUntil?.(kick);

    const missing = SCOPES.filter(s => !granted.includes(s));
    return back(missing.length ? 'partial' : 'connected');
  }

  if (req.method !== 'POST') return json({ error: 'Not found' }, 404);
  const user = await userFromRequest(req);
  if (!user) return json({ error: 'Sign in first' }, 401);
  const body = await req.json().catch(() => ({}));

  if (body.action === 'start') {
    const state = Array.from(crypto.getRandomValues(new Uint8Array(24)), b => b.toString(16).padStart(2, '0')).join('');
    await db.from('oauth_states').delete().lt('created_at', new Date(Date.now() - STATE_TTL_MS).toISOString());
    const { error } = await db.from('oauth_states').insert({ state, user_id: user });
    if (error) { console.error('start: could not save state', error.message); return json({ error: error.message }, 500); }
    console.log('start: state issued');
    const auth = new URL('https://accounts.google.com/o/oauth2/v2/auth');
    auth.search = new URLSearchParams({
      client_id: Deno.env.get('GOOGLE_CLIENT_ID')!,
      redirect_uri: REDIRECT_URI,
      response_type: 'code',
      access_type: 'offline',
      prompt: 'consent', // needed to receive a refresh token on every (re)connect
      include_granted_scopes: 'true',
      scope: SCOPES.join(' '),
      state,
    }).toString();
    return json({ url: auth.toString() });
  }

  if (body.action === 'disconnect') {
    const { data } = await db.from('google_connections').select('refresh_token').eq('user_id', user).maybeSingle();
    if (data) await fetch(`https://oauth2.googleapis.com/revoke?token=${encodeURIComponent(data.refresh_token)}`, { method: 'POST' }).catch(() => {});
    await db.from('google_connections').delete().eq('user_id', user);
    return json({ ok: true });
  }

  return json({ error: 'Unknown action' }, 400);
});
