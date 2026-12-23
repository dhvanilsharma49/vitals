// Approval page for the Claude connector. Supabase Auth sends people here with ?authorization_id=…
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.110.7';
import { SUPABASE_URL, SUPABASE_ANON_KEY } from './config.js';
import { trustedReturn } from './trusted-return.js';

const $ = (id) => document.getElementById(id);
const say = (t) => { $('msg').textContent = t; };
const show = (id, on) => $(id).classList.toggle('hidden', !on);

async function main() {
  // Refuse to run inside another site's frame, where a hidden page could trick someone into clicking Allow.
  if (window.top !== window.self) return say('Open this page in its own tab.');
  const fromUrl = new URLSearchParams(location.search).get('authorization_id');
  if (fromUrl) sessionStorage.setItem('authorization_id', fromUrl);
  const id = fromUrl || sessionStorage.getItem('authorization_id');
  if (!id) return say('Start from Claude: open the connector there and choose Connect.');

  const sb = createClient(SUPABASE_URL, SUPABASE_ANON_KEY);
  const { data: { user } } = await sb.auth.getUser().catch(() => ({ data: { user: null } }));
  if (!user) {
    say('Sign in to Vitals first.'); show('signin', true);
    $('google').onclick = () => sb.auth.signInWithOAuth({ provider: 'google', options: { redirectTo: location.origin + location.pathname, queryParams: { prompt: 'select_account' } } });
    $('pw').onsubmit = async (e) => {
      e.preventDefault();
      const { error } = await sb.auth.signInWithPassword({ email: $('email').value, password: $('password').value });
      if (error) say('Wrong email or password.'); else location.reload();
    };
    return;
  }

  const leave = (to) => { sessionStorage.removeItem('authorization_id'); if (trustedReturn(to)) location.replace(to); else say('Stopped: this request does not lead back to Claude.'); };
  const { data, error } = await sb.auth.oauth.getAuthorizationDetails(id);
  if (error || !data) { sessionStorage.removeItem('authorization_id'); return say('This request has expired. Start again from Claude.'); }
  if (!data.authorization_id) return leave(data.redirect_url); // already approved earlier
  if (!trustedReturn(data.redirect_uri)) { await sb.auth.oauth.denyAuthorization(id, { skipBrowserRedirect: true }); return say('Blocked: this request does not come from Claude.'); }

  $('client').textContent = data.client?.name || 'An app';
  $('host').textContent = new URL(data.redirect_uri).host;
  $('who').textContent = user.email;
  say(''); show('ask', true);
  const decide = (fn) => async () => {
    $('allow').disabled = $('deny').disabled = true;
    const r = await sb.auth.oauth[fn](id, { skipBrowserRedirect: true });
    if (r.error) { show('ask', false); return say('That did not work. Start again from Claude.'); }
    leave(r.data.redirect_url);
  };
  $('allow').onclick = decide('approveAuthorization');
  $('deny').onclick = decide('denyAuthorization');
}
main().catch((e) => { console.error(e); say('Something went wrong. Start again from Claude.'); });
