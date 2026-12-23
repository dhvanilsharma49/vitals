import test from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, readdirSync } from 'node:fs';
import { PGlite } from '@electric-sql/pglite';
import { challenge, open, seal, tokenClientId } from '../functions/_shared/crypto.ts';
import { handleOauth, type State } from '../functions/google-oauth/core.ts';
import { handle } from '../functions/vitals-connector/core.ts';
import { RECORDS, toRecords } from '../functions/_shared/records.ts';
// @ts-ignore plain JS
import { trustedReturn } from '../../js/trusted-return.js';

const KEY = btoa(String.fromCharCode(...crypto.getRandomValues(new Uint8Array(32))));
const GOOD = 'good-token-good-token-good';

test('token encryption: round trip, wrong key, wrong user, tampering', async () => {
  const s = await seal('1//refresh', 'user-a', KEY);
  assert.ok(!s.includes('refresh'));
  assert.equal(await open(s, 'user-a', KEY), '1//refresh');
  assert.notEqual(s, await seal('1//refresh', 'user-a', KEY));
  await assert.rejects(open(s, 'user-b', KEY));
  await assert.rejects(open(s, 'user-a', btoa('x'.repeat(32))));
  await assert.rejects(open(s.slice(0, -6) + 'AAAA==', 'user-a', KEY));
  await assert.rejects(open('1//plain', 'user-a', KEY));
  await assert.rejects(seal('x', 'u', btoa('short')));
});

const records = [
  { kind: 'workout', ts: '2026-12-20T15:00:00Z', end_ts: '2026-12-20T15:40:00Z', data: { type: 'RUNNING', name: 'Run, "easy"\nx', active_sec: 2280, kcal: 300, distance_m: 5000, avg_hr: 150 } },
  { kind: 'meal', ts: '2026-12-20T17:00:00Z', end_ts: null, data: { food: 'Dal', kcal: 400, protein_g: 20, nutrients_g: { sodium: 0.5 } } },
  { kind: 'meal', ts: '2026-12-20T23:00:00Z', end_ts: null, data: { food: 'Roti', kcal: 200, protein_g: 6 } },
  { kind: 'drink', ts: '2026-12-20T18:00:00Z', end_ts: null, data: { ml: 500 } },
  { kind: 'ecg', ts: '2026-12-20T18:00:00Z', end_ts: null, data: { result: 'NORMAL_SINUS_RHYTHM', avg_hr: 61 } },
];
let dataCalls = 0;
const deps = (over = {}) => ({ resource: 'https://p.supabase.co/functions/v1/vitals-connector', authServer: 'https://p.supabase.co/auth/v1', verify: async (t: string) => t === GOOD,
  latestDate: async () => { dataCalls++; return '2026-12-22'; }, overview: async () => { throw new Error('secret db detail'); }, fetchDaily: async () => { dataCalls++; return []; }, fetchSleep: async () => [], fetchSamples: async () => [],
  fetchRecords: async (k: string[]) => { dataCalls++; return records.filter(r => k.includes(r.kind)); }, ...over }) as any;
const call = (name: string, args = {}, headers: Record<string, string> = { authorization: 'Bearer ' + GOOD }, path = '') =>
  handle(new Request('https://x/vitals-connector' + path, { method: 'POST', headers, body: JSON.stringify({ jsonrpc: '2.0', id: 1, method: 'tools/call', params: { name, arguments: args } }) }), deps());

test('connector: every way in without a valid sign-in is refused and touches no data', async () => {
  dataCalls = 0;
  for (const [h, p] of [[{}, ''], [{ authorization: 'Bearer fake-token-fake-token-fake' }, ''], [{ authorization: GOOD }, ''], [{ authorization: 'Basic ' + GOOD }, ''], [{}, '/' + GOOD], [{}, '?key=' + GOOD], [{}, '?access_token=' + GOOD]] as [any, string][]) {
    const r = await call('workouts', {}, h, p);
    assert.equal(r.status, 401); assert.match(r.headers.get('www-authenticate')!, /resource_metadata="https:\/\/p\.supabase\.co\/functions\/v1\/vitals-connector\/\.well-known\/oauth-protected-resource"/);
  }
  const broken = await handle(new Request('https://x/vitals-connector', { method: 'POST', headers: { authorization: 'Bearer ' + GOOD }, body: '{}' }), deps({ verify: async () => { throw new Error('auth down'); } }));
  assert.equal(broken.status, 401);
  assert.equal(dataCalls, 0);
});
test('connector: discovery is public and matches the URL; errors hide internals; limits hold', async () => {
  const m = await (await handle(new Request('https://x/vitals-connector/.well-known/oauth-protected-resource'), deps())).json();
  assert.equal(m.resource, 'https://p.supabase.co/functions/v1/vitals-connector'); assert.deepEqual(m.authorization_servers, ['https://p.supabase.co/auth/v1']);
  const e = await (await call('data_overview')).text(); assert.ok(!e.includes('secret db detail'));
  const big = await handle(new Request('https://x/v', { method: 'POST', headers: { authorization: 'Bearer ' + GOOD }, body: 'x'.repeat(100001) }), deps()); assert.equal(big.status, 413);
});
test('connector: new tools', async () => {
  const t = async (n: string, a = {}) => (await (await call(n, { from: '2026-12-20', to: '2026-12-20', tz: 'America/Toronto', ...a })).json()).result.content[0].text;
  assert.match(await t('workouts'), /2026-12-20,10:00,RUNNING,"Run, ""easy"" x",38,300,5000,,150/);
  assert.match(await t('nutrition'), /2026-12-20,2,600,26,,,,,500,500/);
  assert.match(await t('nutrition', { entries: true }), /12:00,,Dal,400/);
  assert.match(await t('heart_rhythm'), /ecg,NORMAL_SINUS_RHYTHM,61/);
  assert.match(await t('body_measurements'), /Nothing recorded/);
});

function oauth(user: string | null) {
  const db = { states: new Map<string, State>(), saved: [] as string[], exchanged: [] as string[] };
  const as = (u: string | null, body: unknown) => handleOauth(new Request('https://x/google-oauth', { method: 'POST', body: JSON.stringify(body) }), d(u));
  const d = (u: string | null) => ({ dashboard: 'https://dash/', clientId: 'cid', redirectUri: 'https://cb', scopes: ['a', 'b'], cors: {}, user: async () => u,
    saveState: async (s: any) => { db.states.set(s.state, { user_id: s.user_id, code_verifier: s.code_verifier, created_at: new Date().toISOString() }); },
    takeState: async (s: string, usr: string) => { const r = db.states.get(s); if (!r || r.user_id !== usr) return null; db.states.delete(s); return r; },
    exchange: async (c: string, v: string) => { db.exchanged.push(v); return { refresh_token: 'r', scope: 'a b', expires_in: null }; },
    saveConnection: async (usr: string) => { db.saved.push(usr); }, startSync() {}, disconnect: async () => {} });
  return { db, as, d };
}
test('Google connect: a link started by someone else cannot be finished by you', async () => {
  const { db, as, d } = oauth(null);
  const url = new URL((await (await as('attacker', { action: 'start' })).json()).url), state = url.searchParams.get('state')!;
  assert.equal(url.searchParams.get('code_challenge'), await challenge(db.states.get(state)!.code_verifier!));
  const cb = await handleOauth(new Request(`https://x/google-oauth/callback?code=c&state=${state}`), d(null));
  assert.equal(cb.status, 302); assert.equal(db.saved.length, 0, 'callback alone must save nothing');
  assert.equal(new URL(cb.headers.get('location')!).search, '');
  assert.equal((await as('victim', { action: 'finish', code: 'c', state })).status, 403);
  assert.equal((await as(null, { action: 'finish', code: 'c', state })).status, 401);
  assert.deepEqual([db.saved, db.exchanged], [[], []]);
});
test('Google connect: works once for the right user; replays and old links fail', async () => {
  const { db, as } = oauth(null);
  const go = async () => new URL((await (await as('me', { action: 'start' })).json()).url).searchParams.get('state')!;
  const s = await go();
  assert.equal((await (await as('me', { action: 'finish', code: 'c', state: s })).json()).status, 'connected');
  assert.equal((await as('me', { action: 'finish', code: 'c', state: s })).status, 403);
  const old = await go(); db.states.get(old)!.created_at = new Date(Date.now() - 16 * 60000).toISOString();
  assert.equal((await as('me', { action: 'finish', code: 'c', state: old })).status, 403);
  assert.deepEqual(db.saved, ['me']);
});

test('approval page only returns to Claude; connector tokens are recognised', () => {
  assert.ok(trustedReturn('https://claude.ai/api/mcp/auth_callback?code=1'));
  for (const u of ['https://claude.ai.evil.com/api/mcp/auth_callback', 'http://claude.ai/api/mcp/auth_callback', 'https://claude.ai/other', 'https://claude.ai@evil.com/api/mcp/auth_callback', 'javascript:alert(1)', '', undefined]) assert.ok(!trustedReturn(u), String(u));
  const jwt = (c: object) => 'h.' + btoa(JSON.stringify(c)).replace(/=+$/, '') + '.s';
  assert.equal(tokenClientId(jwt({ sub: 'u', client_id: 'abc' })), 'abc'); assert.equal(tokenClientId(jwt({ sub: 'u' })), null);
});

test('Google data parsing', () => {
  const at = (d: string) => d + 'T05:00:00.000Z', P = (k: string, pts: any[]) => toRecords(k, pts, '2026-12-01T05:00:00Z', '2026-12-31T05:00:00Z', at);
  const i = { startTime: '2026-12-20T10:00:00Z', endTime: '2026-12-20T10:30:00Z' };
  assert.deepEqual(P('workout', [{ name: 'users/me/x/w1', exercise: { interval: i, exerciseType: 'RUNNING', displayName: 'Run', activeDuration: '1700.5s', metricsSummary: { caloriesKcal: 300.4, distanceMillimeters: 5000000, steps: '6000', averageHeartRateBeatsPerMinute: '150' } } }])[0].data, { type: 'RUNNING', name: 'Run', active_sec: 1701, kcal: 300, distance_m: 5000, steps: 6000, avg_hr: 150 });
  assert.equal((P('meal', [{ name: 'm', nutritionLog: { interval: i, energy: { kcal: 165 }, nutrients: [{ nutrient: 'PROTEIN', quantity: { grams: 31 } }] } }])[0].data as any).protein_g, 31);
  const ecg = P('ecg', [{ name: 'e', electrocardiogram: { interval: i, resultClassification: 'NORMAL_SINUS_RHYTHM', beatsPerMinuteAvg: '70', waveformSamples: [1, 2] } }]);
  assert.deepEqual(ecg[0].data, { result: 'NORMAL_SINUS_RHYTHM', avg_hr: 70 }); assert.ok(!JSON.stringify(ecg).includes('waveform'));
  assert.deepEqual(P('spo2', [{ dailyOxygenSaturation: { date: { year: 2026, month: 12, day: 20 }, averagePercentage: 96.44 } }])[0].data, { date: '2026-12-20', avg_pct: 96.4 });
  assert.deepEqual(P('weight', [{ name: 'w', weight: { sampleTime: { physicalTime: '2026-12-20T10:00:00Z' }, weightGrams: 75430 } }])[0].data, { kg: 75.4 });
  assert.equal(P('drink', [{ name: 'd', hydrationLog: { interval: { startTime: '2025-01-01T00:00:00Z' } } }, {}, null]).length, 0, 'out of range or odd points are skipped');
  assert.ok(!Object.values(RECORDS).some(r => r.scope.includes('location')));
});

test('database rules, run on a real Postgres with all migrations', async () => {
  const db = new PGlite();
  await db.exec(`create role anon; create role authenticated; create role service_role bypassrls;
    create schema auth; create table auth.users(id uuid primary key, email text, email_confirmed_at timestamptz);
    create function auth.jwt() returns jsonb language sql stable as $$ select coalesce(nullif(current_setting('request.jwt', true), ''), '{}')::jsonb $$;
    create function auth.uid() returns uuid language sql stable as $$ select (auth.jwt() ->> 'sub')::uuid $$;
    grant usage on schema auth to authenticated, anon, service_role; create publication supabase_realtime;`);
  const dir = new URL('../migrations/', import.meta.url);
  for (const f of readdirSync(dir).sort()) if (!f.includes('sync_schedule')) await db.exec(readFileSync(new URL(f, dir), 'utf8')); // that one needs Supabase-only extensions
  const A = '00000000-0000-0000-0000-00000000000a', B = '00000000-0000-0000-0000-00000000000b';
  await db.exec(`insert into auth.users values ('${A}','a@x.co',now()),('${B}','b@x.co',now());
    insert into daily_metrics(user_id,date,steps) values ('${A}','2026-12-20',1); insert into health_records(user_id,kind,id,ts) values ('${A}','ecg','1',now());
    insert into shares(owner_id,viewer_email,owner_email) values ('${A}','b@x.co','a@x.co');`);
  const n = async (role: string, jwt: object, sql: string) => { await db.exec(`begin; set local role ${role}; select set_config('request.jwt','${JSON.stringify(jwt)}',true)`); try { return (await db.query(sql)).rows.length; } catch { return 'denied'; } finally { await db.exec('rollback'); } };
  const me = { sub: A, email: 'a@x.co' }, viewer = { sub: B, email: 'b@x.co' }, bot = { ...me, client_id: 'claude' };
  assert.equal(await n('authenticated', me, 'select * from health_records'), 1);
  assert.equal(await n('authenticated', viewer, 'select * from daily_metrics'), 1, 'sharing still works');
  assert.equal(await n('authenticated', viewer, 'select * from health_records'), 0, 'new data is not shared');
  for (const t of ['daily_metrics', 'health_records', 'shares']) assert.equal(await n('authenticated', bot, `select * from ${t}`), 0, 'connector token on ' + t);
  assert.equal(await n('authenticated', bot, `insert into shares(owner_id,viewer_email,owner_email) values ('${A}','evil@x.co','a@x.co') returning 1`), 'denied');
  assert.equal(await n('authenticated', me, `insert into shares(owner_id,viewer_email,owner_email) values ('${A}','ok@x.co','a@x.co') returning 1`), 1);
  assert.equal(await n('authenticated', me, `insert into health_records(user_id,kind,id,ts) values ('${A}','ecg','2',now())`), 'denied');
  for (const t of ['health_records', 'daily_metrics', 'google_connections', 'oauth_states']) assert.equal(await n('anon', {}, `select * from ${t}`), 'denied');
  assert.equal(await n('authenticated', me, 'select * from google_connections'), 'denied');
});
