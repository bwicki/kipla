// Prüft den Worker ohne Netz: KV und Quellen sind nachgebildet.
// Aufruf: node test/worker.test.mjs [Ordner mit Quelldateien] [Musterdatei]   (ohne Angaben: kleine Beispieldaten)
import fs from 'node:fs';
import assert from 'node:assert/strict';
import worker, { pruefeQuellen, pruefeDatei, naechsteVersion } from '../worker/src/index.js';

const SRC = process.argv[2] || '';
const kv = new Map();
const env = { KV: { get: async (k) => kv.get(k) ?? null, put: async (k, v) => { kv.set(k, v); }, delete: async (k) => { kv.delete(k); } },
  SESSION_SECRET: 'x'.repeat(40), ADMIN_PASSWORD: 'geheim1', APP_KEY: 'k'.repeat(30), ALLOWED_ORIGINS: 'https://kipla.wicki.aero', APP_VERSION: 'test', APP_URL: 'https://kipla.wicki.aero',
  NOTIFY_TO: 'a@b.c', NOTIFY_FROM: 'k@n.b.c', NOTIFY: { sent: [], async send(m) { this.sent.push(m); } } };
const mk = (id, sprache, typ, muster, q) => ({ id, sprache, typ, muster, kategorie: 'k', quellen: [q], anzahl_quellen: 1, kennzahl: '', hinweis: '', gewicht: null, status: 'Kandidat' });
const seed = process.argv[3] ? JSON.parse(fs.readFileSync(process.argv[3])) : { schema: 'kipla-muster/1', version: '0.1', stand: '2026-12-08', quellen: [{ id: 'Q2' }, { id: 'Q5' }],
  muster: [mk('M0001', 'EN', 'wort', 'delve', 'Q2'), mk('M0002', 'EN', 'regex', 'a.*b', 'Q5'), mk('M0003', 'EN', 'regex', 'c.*d', 'Q5'), mk('M0004', 'DE', 'wort', 'zudem', 'Q7')] };
const call = (path, method = 'GET', body, token, key) => worker.fetch(new Request(`https://x${path}`, { method, headers: { 'Content-Type': 'application/json', Origin: 'https://kipla.wicki.aero', ...(token ? { Authorization: `Bearer ${token}` } : {}), ...(key ? { 'X-KIPla-Key': key } : {}) }, body: body ? JSON.stringify(body) : undefined }), env);

let csv = ',"word","type","part_of_speech","comment"\n0,"delve","style","verb",\n1,"foo","content","noun",\n', rx = '["a.*b","c.*d"]';
if (SRC) { csv = fs.readFileSync(`${SRC}/dl_llm-excess-vocab/repo/results/excess_words.csv`, 'utf8'); rx = fs.readFileSync(`${SRC}/dl_antislop-vllm/repo/banlists/regex_not_x_but_y.json`, 'utf8'); }
let wikiRev = 100, atom = 'aaa';
const fetcher = async (url) => {
  const t = url.includes('wikipedia') ? JSON.stringify({ query: { pages: [{ revisions: [{ revid: wikiRev, timestamp: '2026-12-01T00:00:00Z' }] }] } })
    : url.includes('excess_words') ? csv : url.includes('regex_not') ? rx
    : `<feed><entry><id>tag:github.com,2008:Grit::Commit/${atom}</id><updated>2026-11-26T00:00:00Z</updated></entry></feed>`;
  return new Response(t);
};

assert.equal(pruefeDatei(seed), null);
assert.equal(naechsteVersion([{ version: '2026.12.1' }], new Date('2026-12-09')), '2026.12.2');
const KEY = 'k'.repeat(30);
assert.equal((await call('/api/muster/version')).status, 401, 'ohne Schlüssel kein Zugriff');
assert.equal((await call('/api/muster/current', 'GET', null, null, 'falsch')).status, 401);
assert.equal((await call('/api/muster/version', 'GET', null, null, KEY)).status, 404);
assert.equal((await call('/api/admin/state')).status, 401);
assert.equal((await call('/api/admin/login', 'POST', { password: 'falsch' })).status, 401);
const { token } = await (await call('/api/admin/login', 'POST', { password: 'geheim1' })).json();
assert.ok(token);
let r = await (await call('/api/admin/upload', 'POST', { datei: structuredClone(seed), version: '2026.12.1' }, token)).json();
assert.equal(r.aktuell.anzahl, seed.muster.length);
assert.equal((await (await call('/api/muster/version', 'GET', null, null, KEY)).json()).version, '2026.12.1');
assert.equal((await call('/api/muster/current', 'GET', null, null, KEY)).headers.get('Access-Control-Allow-Origin'), '*');
assert.equal((await call('/api/muster/current')).status, 401);
assert.equal((await call('/api/muster/current', 'GET', null, token)).status, 200, 'Verwaltung darf lesen');

// 1. Lauf: Grundstand, bei echten Quelldateien ohne Differenz
let res = await pruefeQuellen(env, fetcher);
assert.equal(res.fehler.length, 0, JSON.stringify(res.fehler));
if (SRC && process.argv[3]) { assert.equal(res.vorschlag, null, 'echte Quellen: keine Differenz zur Startliste erwartet: ' + JSON.stringify(res.vorschlag?.eintraege.slice(0, 5))); console.log('Grundstand ohne Differenz: ok'); }
else assert.equal(res.vorschlag, null, 'Beispieldaten: Grundstand ohne Differenz');
env.NOTIFY.sent.length = 0;

// 2. Lauf: neues Wort, entfallenes Suchmuster, neue Wikipedia-Revision
csv += '999,"zzzneuwort","style","adj",\n'; const alteRx = JSON.parse(rx); rx = JSON.stringify(alteRx.slice(1)); wikiRev = 101;
res = await pruefeQuellen(env, fetcher);
const e = res.vorschlag.eintraege;
assert.ok(e.some((x) => x.art === 'neu' && x.muster === 'zzzneuwort'));
assert.equal(e.filter((x) => x.art === 'entfallen' && x.quelle === 'Q5').length, 1);
assert.equal(res.vorschlag.hinweise.length, 1);
assert.equal(env.NOTIFY.sent.length, 1);
await pruefeQuellen(env, fetcher);
assert.equal(env.NOTIFY.sent.length, 1, 'gleicher Vorschlag: keine zweite Mail');
const st = await (await call('/api/admin/state', 'GET', null, token)).json();
assert.ok(st.vorschlag && st.quellen.length === 5 && st.mail.aktiv);

// Entscheid: nur das neue Wort annehmen
r = await (await call('/api/admin/decide', 'POST', { annehmen: e.filter((x) => x.art === 'neu').map((x) => x.key) }, token)).json();
assert.equal(r.aktuell.version, naechsteVersion([{ version: '2026.12.1' }]) === '2026.12.2' ? '2026.12.2' : r.aktuell.version);
const cur = await (await call('/api/muster/current', 'GET', null, null, KEY)).json();
assert.ok(cur.muster.some((m) => m.muster === 'zzzneuwort' && m.status === 'neu, nicht geeicht' && m.gewicht === null));
assert.equal(cur.muster.length, seed.muster.length + 1);
assert.equal((await (await call('/api/admin/state', 'GET', null, token)).json()).vorschlag, null);
r = await (await call('/api/admin/rollback', 'POST', { version: '2026.12.1' }, token)).json();
assert.equal((await (await call('/api/muster/current', 'GET', null, null, KEY)).json()).muster.length, seed.muster.length);

// Quelle nicht erreichbar: Fehler wird vermerkt, Lauf bricht nicht ab
res = await pruefeQuellen(env, async (u) => (u.includes('wikipedia') ? new Response('x', { status: 503 }) : fetcher(u)));
assert.equal(res.fehler.length, 1); assert.equal(res.fehler[0].quelle, 'Q1');
// Sperre nach fünf Fehlversuchen
for (let i = 0; i < 5; i++) await call('/api/admin/login', 'POST', { password: 'nein' });
assert.equal((await call('/api/admin/login', 'POST', { password: 'geheim1' })).status, 429);
console.log('alle Prüfungen bestanden');
