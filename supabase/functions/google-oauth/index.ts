// Connect a Google account (Fitbit data) to the signed-in dashboard user. The flow itself is in core.ts.
//
//  POST {action:"start"}                 → { url } to open at Google
//  GET  /google-oauth/callback           Google returns here; the code is passed back to the dashboard
//  POST {action:"finish", code, state}   → saves the connection, only for the user who started it
//  POST {action:"disconnect"}            → revokes and removes the stored connection
//
// Secrets: GOOGLE_CLIENT_ID, GOOGLE_CLIENT_SECRET, TOKEN_KEY (openssl rand -base64 32), DASHBOARD_URL.
import { admin, CORS, REDIRECT_URI, SCOPES, storedRefreshToken, tokenKey, userFromRequest } from '../_shared/google.ts';
import { seal } from '../_shared/crypto.ts';
import { handleOauth, STATE_TTL_MS } from './core.ts';

Deno.serve(async (req) => {
  const db = admin();
  try {
    return await handleOauth(req, {
      dashboard: Deno.env.get('DASHBOARD_URL') || 'http://127.0.0.1:8787/',
      clientId: Deno.env.get('GOOGLE_CLIENT_ID')!, redirectUri: REDIRECT_URI, scopes: SCOPES, cors: CORS,
      user: userFromRequest,
      async saveState(s) {
        tokenKey(); // fail before sending anyone to Google if tokens could not be stored safely
        await db.from('oauth_states').delete().lt('created_at', new Date(Date.now() - STATE_TTL_MS).toISOString());
        const { error } = await db.from('oauth_states').insert(s);
        if (error) throw error;
      },
      async takeState(state, user) {
        const { data, error } = await db.from('oauth_states').delete().eq('state', state).eq('user_id', user).select().maybeSingle();
        if (error) throw error;
        return data;
      },
      async exchange(code, verifier) {
        const res = await fetch('https://oauth2.googleapis.com/token', {
          method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' },
          body: new URLSearchParams({ code, code_verifier: verifier, client_id: Deno.env.get('GOOGLE_CLIENT_ID')!, client_secret: Deno.env.get('GOOGLE_CLIENT_SECRET')!, redirect_uri: REDIRECT_URI, grant_type: 'authorization_code' }),
        });
        const tok = await res.json().catch(() => ({}));
        if (!res.ok || !tok.refresh_token) { console.error('token exchange failed', tok.error); return null; }
        return { refresh_token: tok.refresh_token, scope: tok.scope ?? '', expires_in: tok.refresh_token_expires_in ?? null };
      },
      async saveConnection(user, c) {
        const { data: old } = await db.from('google_connections').select('scopes').eq('user_id', user).maybeSingle();
        const had = new Set(String(old?.scopes ?? '').split(' '));
        const { error } = await db.from('google_connections').upsert({
          user_id: user, refresh_token: await seal(c.refresh_token, user, tokenKey()), scopes: c.scope,
          connected_at: new Date().toISOString(), last_error: null, expiry_known: true,
          refresh_expires_at: c.expires_in ? new Date(Date.now() + c.expires_in * 1000).toISOString() : null,
          // New permissions: import the past year again so the new data has history too.
          ...(c.scope.split(' ').some(s => !had.has(s)) ? { backfilled_to: null } : {}),
        });
        if (error) throw error;
      },
      startSync() {
        const kick = fetch(`${Deno.env.get('SUPABASE_URL')}/functions/v1/google-sync`, {
          method: 'POST', headers: { 'x-ingest-key': Deno.env.get('INGEST_KEY') ?? '', 'content-type': 'application/json' }, body: '{}',
        }).catch(() => console.error('could not start the first sync'));
        // @ts-ignore EdgeRuntime is provided by Supabase
        globalThis.EdgeRuntime?.waitUntil?.(kick);
      },
      async disconnect(user) {
        const { data } = await db.from('google_connections').select('refresh_token').eq('user_id', user).maybeSingle();
        if (data) {
          try {
            await fetch('https://oauth2.googleapis.com/revoke', { method: 'POST', headers: { 'content-type': 'application/x-www-form-urlencoded' }, body: new URLSearchParams({ token: await storedRefreshToken(db, user, data.refresh_token) }) });
          } catch { console.error('revoke failed; removing the stored connection anyway'); }
        }
        const { error } = await db.from('google_connections').delete().eq('user_id', user);
        if (error) throw error;
      },
    });
  } catch (e) {
    console.error('google-oauth', (e as Error).message);
    return new Response(JSON.stringify({ error: 'Something went wrong. Please try again.' }), { status: 500, headers: { 'content-type': 'application/json', ...CORS } });
  }
});
