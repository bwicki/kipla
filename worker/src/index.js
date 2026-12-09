/* WPA KIPla Indexer — Muster-Worker (Cloudflare Worker, KV). © 2026 Balthasar Wicki, Wicki Aero GmbH. Siehe LICENSE.
 *
 * Aufgabe: beobachtet die öffentlichen Quellen für KI-Sprachmuster, erstellt Änderungsvorschläge und stellt die
 * freigegebene Musterdatei bereit. Der Worker erhält nie Dokumente oder Texte aus der Kanzlei.
 *
 * Öffentlich:
 *   GET  /api/health
 * Anwendung (Kopfzeile X-KIPla-Key: <APP_KEY>; die Musterdatei ist nicht öffentlich):
 *   GET  /api/muster/version     { version, stand, anzahl, sha256, freigegeben }
 *   GET  /api/muster/current     freigegebene Musterdatei (JSON, Schema kipla-muster/1)
 * Verwaltung (Authorization: Bearer <Sitzung>, HMAC-signiert, 12 h):
 *   POST /api/admin/login        { password } — gegen das Worker-Secret ADMIN_PASSWORD
 *   GET  /api/admin/state        Quellenstand, offener Vorschlag, Versionen
 *   POST /api/admin/check        Quellen jetzt prüfen
 *   POST /api/admin/upload       Musterdatei hochladen und freigeben { datei, version? }
 *   POST /api/admin/decide       Vorschlag entscheiden { annehmen: [key], version? } — erzeugt eine neue Version
 *   POST /api/admin/discard      offenen Vorschlag verwerfen
 *   POST /api/admin/rollback     { version } — frühere Version wieder freigeben
 * Geplant: monatlich (siehe wrangler.toml). Secrets: SESSION_SECRET, ADMIN_PASSWORD, APP_KEY. Bindings: KV, optional NOTIFY (send_email).
 */
const enc = new TextEncoder();
const b64u = (buf) => btoa(String.fromCharCode(...new Uint8Array(buf))).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
const json = (data, status = 200, headers = {}) => new Response(JSON.stringify(data), { status, headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store', ...headers } });
const now = () => new Date().toISOString();
const norm = (s) => String(s).trim().toLowerCase();
const UA = { 'User-Agent': 'kipla-muster-worker (+https://kipla.wicki.aero)', Accept: '*/*' };

async function hmac(secret, data) {
  const key = await crypto.subtle.importKey('raw', enc.encode(secret), { name: 'HMAC', hash: 'SHA-256' }, false, ['sign']);
  return b64u(await crypto.subtle.sign('HMAC', key, enc.encode(data)));
}
async function sha256(text) {
  const d = await crypto.subtle.digest('SHA-256', enc.encode(text));
  return [...new Uint8Array(d)].map((b) => b.toString(16).padStart(2, '0')).join('');
}
async function safeEqual(env, a, b) {
  const [x, y] = await Promise.all([hmac(env.SESSION_SECRET, `cmp:${a}`), hmac(env.SESSION_SECRET, `cmp:${b}`)]);
  let d = x.length ^ y.length;
  for (let i = 0; i < Math.min(x.length, y.length); i++) d |= x.charCodeAt(i) ^ y.charCodeAt(i);
  return d === 0;
}
const SESSION_MS = 12 * 3600 * 1000;
async function makeSession(env) {
  const payload = `admin.${Date.now() + SESSION_MS}`;
  return `${payload}.${await hmac(env.SESSION_SECRET, payload)}`;
}
async function isAdmin(env, req) {
  const m = /^Bearer (admin\.(\d+))\.([A-Za-z0-9_-]+)$/.exec(req.headers.get('Authorization') || '');
  if (!m || Number(m[2]) < Date.now()) return false;
  return (await hmac(env.SESSION_SECRET, m[1])) === m[3];
}
const getJ = async (env, key, dflt = null) => { const v = await env.KV.get(key); return v ? JSON.parse(v) : dflt; };
const putJ = (env, key, val, opt) => env.KV.put(key, JSON.stringify(val), opt);

/* ---------- Quellen ----------
 * art «liste»: maschinenlesbare Liste, der Worker bildet die Differenz zur freigegebenen Musterdatei.
 * art «stand»: nur der Stand wird beobachtet; die Durchsicht erfolgt von Hand (Link im Vorschlag).
 */
export const QUELLEN = [
  { id: 'Q1', name: 'Wikipedia: Signs of AI writing', art: 'stand',
    url: 'https://en.wikipedia.org/w/api.php?action=query&prop=revisions&titles=Wikipedia:Signs_of_AI_writing&rvprop=ids%7Ctimestamp&format=json&formatversion=2',
    stand: (t) => { const r = JSON.parse(t).query.pages[0].revisions[0]; return { marke: String(r.revid), datum: r.timestamp }; },
    link: (alt, neu) => `https://en.wikipedia.org/w/index.php?title=Wikipedia:Signs_of_AI_writing&diff=${neu}&oldid=${alt}` },
  { id: 'Q2', name: 'Kobak et al., excess_words.csv', art: 'liste', sprache: 'EN', typ: 'wort', kategorie: 'Überschuss-Wortschatz (Stil)',
    url: 'https://raw.githubusercontent.com/berenslab/llm-excess-vocab/HEAD/results/excess_words.csv',
    liste: csvStilwoerter },
  { id: 'Q3', name: 'Juzek & Ward, delve', art: 'stand', url: 'https://github.com/tjuzek/delve/commits.atom', stand: atomStand,
    link: () => 'https://github.com/tjuzek/delve/commits' },
  { id: 'Q4', name: 'Juzek, ai-34-languages (LexA-Index)', art: 'stand', url: 'https://github.com/tjuzek/ai-34-languages/commits.atom', stand: atomStand,
    link: () => 'https://github.com/tjuzek/ai-34-languages/commits' },
  { id: 'Q5', name: 'Paech, antislop: regex_not_x_but_y.json', art: 'liste', sprache: 'EN', typ: 'regex', kategorie: 'Kontrast-Rahmung «not X, but Y»',
    url: 'https://raw.githubusercontent.com/sam-paech/antislop-vllm/HEAD/banlists/regex_not_x_but_y.json',
    liste: (t) => JSON.parse(t).map(String) },
];
/** Liest die Spalten «word» und «type» anhand der Kopfzeile; übernimmt nur Stilwörter. */
function csvStilwoerter(t) {
  const zeilen = t.split(/\r?\n/).filter(Boolean).map((l) => l.split(',').map((c) => c.trim().replace(/^"|"$/g, '')));
  const iw = zeilen[0].indexOf('word'), it = zeilen[0].indexOf('type');
  if (iw < 0 || it < 0) throw new Error('Spalten «word»/«type» nicht gefunden');
  return zeilen.slice(1).filter((c) => /^(style|style\/content|content\/style)$/.test(c[it] || '')).map((c) => c[iw]).filter(Boolean);
}
function atomStand(t) {
  const e = /<entry>([\s\S]*?)<\/entry>/.exec(t);
  if (!e) throw new Error('kein Eintrag im Feed');
  const id = /<id>([^<]+)<\/id>/.exec(e[1]); const up = /<updated>([^<]+)<\/updated>/.exec(e[1]);
  return { marke: id ? id[1].split('/').pop() : '', datum: up ? up[1] : '' };
}

/** Prüft alle Quellen. Ergebnis: neuer Quellenstand und, falls nötig, ein Vorschlag. */
export async function pruefeQuellen(env, fetcher = fetch) {
  const stand = await getJ(env, 'quellen:stand', {});
  const datei = await getJ(env, 'muster:current', null);
  const muster = datei ? datei.muster : [];
  const eintraege = [], hinweise = [], fehler = [];
  for (const q of QUELLEN) {
    const alt = stand[q.id] || {};
    try {
      const res = await fetcher(q.url, { headers: UA, cf: { cacheTtl: 0 } });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const text = await res.text();
      if (q.art === 'stand') {
        const s = q.stand(text);
        if (alt.marke && alt.marke !== s.marke) hinweise.push({ quelle: q.id, name: q.name, text: `Neuer Stand vom ${s.datum.slice(0, 10)} (bisher ${String(alt.datum || '').slice(0, 10)}). Durchsicht von Hand nötig.`, link: q.link(alt.marke, s.marke) });
        stand[q.id] = { ...s, geprueft: now(), fehler: null };
      } else {
        const quellListe = q.liste(text);
        if (!quellListe.length) throw new Error('Liste leer oder Format geändert');
        const marke = (await sha256(quellListe.join('\n'))).slice(0, 16);
        if (datei) {
          const inDatei = new Map(muster.filter((m) => m.quellen.includes(q.id) && m.typ === q.typ).map((m) => [norm(m.muster), m]));
          const inQuelle = new Set(quellListe.map(norm));
          for (const w of quellListe) if (!inDatei.has(norm(w))) eintraege.push({ key: `${q.id}:neu:${norm(w)}`, quelle: q.id, art: 'neu', sprache: q.sprache, typ: q.typ, kategorie: q.kategorie, muster: w });
          for (const [k, m] of inDatei) if (!inQuelle.has(k)) eintraege.push({ key: `${q.id}:entfallen:${k}`, quelle: q.id, art: 'entfallen', sprache: m.sprache, typ: m.typ, kategorie: m.kategorie, muster: m.muster, id: m.id, weitereQuellen: m.quellen.filter((x) => x !== q.id) });
        }
        stand[q.id] = { marke, datum: now(), anzahl: quellListe.length, geprueft: now(), fehler: null };
      }
    } catch (e) {
      stand[q.id] = { ...alt, geprueft: now(), fehler: String(e.message || e) };
      fehler.push({ quelle: q.id, name: q.name, text: String(e.message || e) });
    }
  }
  await putJ(env, 'quellen:stand', stand);
  let vorschlag = null;
  if (eintraege.length || hinweise.length) {
    const offen = await getJ(env, 'vorschlag:offen', null);
    // offene Handhinweise bleiben erhalten, bis der Vorschlag entschieden oder verworfen ist
    const alteHinweise = offen ? offen.hinweise.filter((h) => !hinweise.some((n) => n.quelle === h.quelle)) : [];
    vorschlag = { erstellt: now(), basis: datei ? datei.version : null, eintraege, hinweise: [...alteHinweise, ...hinweise] };
    const neuSig = await sha256(JSON.stringify([vorschlag.eintraege.map((e) => e.key).sort(), vorschlag.hinweise.map((h) => h.link + h.text).sort()]));
    vorschlag.sig = neuSig;
    await putJ(env, 'vorschlag:offen', vorschlag);
    if (!offen || offen.sig !== neuSig) await benachrichtige(env, vorschlag, fehler);
  }
  await putJ(env, 'lauf:letzter', { zeit: now(), eintraege: eintraege.length, hinweise: hinweise.length, fehler });
  return { stand, vorschlag, fehler };
}

async function benachrichtige(env, v, fehler) {
  if (!env.NOTIFY || !env.NOTIFY_TO || !env.NOTIFY_FROM) return false;
  const neu = v.eintraege.filter((e) => e.art === 'neu').length, weg = v.eintraege.filter((e) => e.art === 'entfallen').length;
  const zeilen = [
    'Der Muster-Worker hat Änderungen in den Quellen gefunden.', '',
    `Neue Muster: ${neu}`, `Entfallene Muster: ${weg}`, `Quellen mit neuem Stand (Durchsicht von Hand): ${v.hinweise.length}`,
    ...v.hinweise.map((h) => `  ${h.quelle} ${h.name}: ${h.link}`),
    ...(fehler.length ? ['', 'Nicht erreichbare Quellen:', ...fehler.map((f) => `  ${f.quelle} ${f.name}: ${f.text}`)] : []),
    '', `Entscheiden: ${env.APP_URL}/admin.html`, '', 'Ohne Freigabe ändert sich an der Musterdatei nichts.',
  ];
  try {
    await env.NOTIFY.send({ from: env.NOTIFY_FROM, to: env.NOTIFY_TO, subject: `KIPla Muster: Änderungsvorschlag (${neu} neu, ${weg} entfallen, ${v.hinweise.length} Hinweise)`, text: zeilen.join('\n') });
    return true;
  } catch (e) {
    await putJ(env, 'mail:fehler', { zeit: now(), text: String(e.message || e) });
    return false;
  }
}

/* ---------- Musterdatei ---------- */
export function pruefeDatei(d) {
  if (!d || typeof d !== 'object') return 'Datei ist kein JSON-Objekt';
  if (d.schema !== 'kipla-muster/1') return 'Schema muss «kipla-muster/1» sein';
  if (!Array.isArray(d.muster) || !d.muster.length) return 'Feld «muster» fehlt oder ist leer';
  if (!Array.isArray(d.quellen)) return 'Feld «quellen» fehlt';
  const ids = new Set();
  for (const m of d.muster) {
    if (!m.id || !m.muster || !m.typ || !m.sprache || !Array.isArray(m.quellen)) return `Muster unvollständig: ${JSON.stringify(m).slice(0, 80)}`;
    if (!['wort', 'wendung', 'regex', 'struktur', 'format'].includes(m.typ)) return `Unbekannter Typ bei ${m.id}`;
    if (ids.has(m.id)) return `Kennung doppelt: ${m.id}`;
    ids.add(m.id);
    if (m.typ === 'regex') { try { new RegExp(m.muster.replace(/\(\?i\)/g, ''), 'iu'); } catch { /* Suchmuster in fremder Syntax bleiben erlaubt */ } }
  }
  return null;
}
export function naechsteVersion(versionen, heute = new Date()) {
  const p = `${heute.getUTCFullYear()}.${String(heute.getUTCMonth() + 1).padStart(2, '0')}`;
  const n = versionen.filter((v) => v.version.startsWith(`${p}.`)).map((v) => Number(v.version.split('.')[2]) || 0);
  return `${p}.${(n.length ? Math.max(...n) : 0) + 1}`;
}
async function gibFrei(env, datei, quelle) {
  const versionen = await getJ(env, 'muster:versionen', []);
  if (versionen.some((v) => v.version === datei.version)) throw new Error(`Version ${datei.version} besteht bereits`);
  datei.freigegeben = now();
  const text = JSON.stringify(datei);
  const hash = await sha256(text);
  await env.KV.put(`muster:v:${datei.version}`, text);
  await env.KV.put('muster:current', text);
  const meta = { version: datei.version, stand: datei.stand, anzahl: datei.muster.length, sha256: hash, freigegeben: datei.freigegeben, herkunft: quelle };
  versionen.push(meta);
  await putJ(env, 'muster:versionen', versionen);
  await putJ(env, 'muster:meta', meta);
  return meta;
}

/* ---------- Routen ---------- */
async function route(req, env, url) {
  const p = url.pathname.replace(/\/+$/, ''), m = req.method;
  if (p === '/api/health') return json({ ok: true, app: env.APP_VERSION, zeit: now() });
  if ((p === '/api/muster/version' || p === '/api/muster/current') && m === 'GET') {
    // Die Musterdatei ist nicht öffentlich: Zugriff nur mit dem Schlüssel der Anwendung oder als angemeldete Verwaltung.
    if (!env.APP_KEY) return json({ error: 'Worker-Secret APP_KEY fehlt' }, 503);
    const key = req.headers.get('X-KIPla-Key') || '';
    if (!(key && await safeEqual(env, key, env.APP_KEY)) && !(await isAdmin(env, req))) return json({ error: 'Schlüssel fehlt oder ist falsch' }, 401);
    if (p === '/api/muster/version') {
      const meta = await getJ(env, 'muster:meta', null);
      return meta ? json(meta) : json({ error: 'Noch keine Musterdatei freigegeben' }, 404);
    }
    const t = await env.KV.get('muster:current');
    return t ? new Response(t, { headers: { 'Content-Type': 'application/json; charset=utf-8', 'Cache-Control': 'no-store' } }) : json({ error: 'Noch keine Musterdatei freigegeben' }, 404);
  }
  if (p === '/api/admin/login' && m === 'POST') {
    const ip = req.headers.get('CF-Connecting-IP') || 'x';
    const fk = `login:fehl:${ip}`;
    const f = await getJ(env, fk, { n: 0 });
    if (f.n >= 5) return json({ error: 'Zu viele Fehlversuche. In 15 Minuten erneut versuchen.' }, 429);
    const body = await req.json().catch(() => ({}));
    if (!env.ADMIN_PASSWORD || !(await safeEqual(env, String(body.password || ''), env.ADMIN_PASSWORD))) {
      await putJ(env, fk, { n: f.n + 1 }, { expirationTtl: 900 });
      return json({ error: 'Kennwort falsch' }, 401);
    }
    await env.KV.delete(fk);
    return json({ token: await makeSession(env), gueltigBis: Date.now() + SESSION_MS });
  }
  if (!p.startsWith('/api/admin/')) return json({ error: 'Nicht gefunden' }, 404);
  if (!(await isAdmin(env, req))) return json({ error: 'Nicht angemeldet' }, 401);

  if (p === '/api/admin/state' && m === 'GET') {
    const [stand, vorschlag, versionen, meta, lauf, mailFehler] = await Promise.all([getJ(env, 'quellen:stand', {}), getJ(env, 'vorschlag:offen', null), getJ(env, 'muster:versionen', []), getJ(env, 'muster:meta', null), getJ(env, 'lauf:letzter', null), getJ(env, 'mail:fehler', null)]);
    return json({ quellen: QUELLEN.map((q) => ({ id: q.id, name: q.name, art: q.art, ...(stand[q.id] || {}) })), vorschlag, versionen, aktuell: meta, lauf, mail: { aktiv: !!(env.NOTIFY && env.NOTIFY_TO && env.NOTIFY_FROM), an: env.NOTIFY_TO || '', fehler: mailFehler } });
  }
  if (p === '/api/admin/check' && m === 'POST') {
    const r = await pruefeQuellen(env);
    return json({ ok: true, eintraege: r.vorschlag ? r.vorschlag.eintraege.length : 0, hinweise: r.vorschlag ? r.vorschlag.hinweise.length : 0, fehler: r.fehler });
  }
  if (p === '/api/admin/upload' && m === 'POST') {
    const body = await req.json().catch(() => null);
    const datei = body && body.datei;
    const err = pruefeDatei(datei);
    if (err) return json({ error: err }, 400);
    const versionen = await getJ(env, 'muster:versionen', []);
    datei.version = String(body.version || '').trim() || naechsteVersion(versionen);
    if (!/^\d{4}\.\d{2}\.\d+$/.test(datei.version)) return json({ error: 'Version im Format JJJJ.MM.n erwartet' }, 400);
    datei.stand = now().slice(0, 10);
    return json({ ok: true, aktuell: await gibFrei(env, datei, 'hochgeladen') });
  }
  if (p === '/api/admin/decide' && m === 'POST') {
    const body = await req.json().catch(() => ({}));
    const v = await getJ(env, 'vorschlag:offen', null);
    const datei = await getJ(env, 'muster:current', null);
    if (!v) return json({ error: 'Kein offener Vorschlag' }, 400);
    if (!datei) return json({ error: 'Noch keine Musterdatei freigegeben' }, 400);
    if (v.basis !== datei.version) return json({ error: `Vorschlag bezieht sich auf Version ${v.basis}, freigegeben ist ${datei.version}. Quellen neu prüfen.` }, 409);
    const an = new Set(Array.isArray(body.annehmen) ? body.annehmen : []);
    const gewaehlt = v.eintraege.filter((e) => an.has(e.key));
    if (!gewaehlt.length) { await env.KV.delete('vorschlag:offen'); return json({ ok: true, geaendert: 0, aktuell: await getJ(env, 'muster:meta', null) }); }
    let max = Math.max(0, ...datei.muster.map((x) => Number(String(x.id).replace(/\D/g, '')) || 0));
    for (const e of gewaehlt) {
      if (e.art === 'neu') {
        const da = datei.muster.find((x) => x.sprache === e.sprache && x.typ === e.typ && norm(x.muster) === norm(e.muster));
        if (da) { if (!da.quellen.includes(e.quelle)) { da.quellen.push(e.quelle); da.anzahl_quellen = da.quellen.length; } continue; }
        datei.muster.push({ id: `M${String(++max).padStart(4, '0')}`, sprache: e.sprache, typ: e.typ, muster: e.muster, kategorie: e.kategorie, quellen: [e.quelle], anzahl_quellen: 1, kennzahl: '', hinweis: '', gewicht: null, status: 'neu, nicht geeicht' });
      } else {
        const i = datei.muster.findIndex((x) => x.id === e.id);
        if (i < 0) continue;
        const rest = datei.muster[i].quellen.filter((x) => x !== e.quelle);
        if (rest.length) { datei.muster[i].quellen = rest; datei.muster[i].anzahl_quellen = rest.length; } else datei.muster.splice(i, 1);
      }
    }
    const versionen = await getJ(env, 'muster:versionen', []);
    datei.version = String(body.version || '').trim() || naechsteVersion(versionen);
    datei.stand = now().slice(0, 10);
    const meta = await gibFrei(env, datei, `Vorschlag vom ${v.erstellt.slice(0, 10)}`);
    await env.KV.delete('vorschlag:offen');
    return json({ ok: true, geaendert: gewaehlt.length, aktuell: meta });
  }
  if (p === '/api/admin/discard' && m === 'POST') { await env.KV.delete('vorschlag:offen'); return json({ ok: true }); }
  if (p === '/api/admin/rollback' && m === 'POST') {
    const body = await req.json().catch(() => ({}));
    const versionen = await getJ(env, 'muster:versionen', []);
    const meta = versionen.find((x) => x.version === body.version);
    const t = meta && await env.KV.get(`muster:v:${meta.version}`);
    if (!t) return json({ error: 'Version nicht gefunden' }, 404);
    await env.KV.put('muster:current', t);
    await putJ(env, 'muster:meta', meta);
    await env.KV.delete('vorschlag:offen');
    return json({ ok: true, aktuell: meta });
  }
  return json({ error: 'Nicht gefunden' }, 404);
}

export default {
  async fetch(req, env) {
    const url = new URL(req.url);
    const admin = url.pathname.startsWith('/api/admin/');
    const origin = req.headers.get('Origin') || '';
    const allowed = (env.ALLOWED_ORIGINS || '').split(',').map((s) => s.trim()).filter(Boolean);
    // Musterdatei: jeder Ursprung erlaubt (die lokale Anwendung hat keinen festen), aber nur mit Schlüssel. Verwaltung: nur eigene Seiten.
    const cors = { 'Access-Control-Allow-Origin': admin ? (allowed.includes(origin) ? origin : (allowed[0] || '')) : '*', 'Access-Control-Allow-Methods': 'GET,POST,OPTIONS', 'Access-Control-Allow-Headers': 'Content-Type, Authorization, X-KIPla-Key', 'Access-Control-Max-Age': '86400', Vary: 'Origin' };
    if (req.method === 'OPTIONS') return new Response(null, { status: 204, headers: cors });
    try {
      const res = await route(req, env, url);
      for (const [k, v] of Object.entries(cors)) res.headers.set(k, v);
      return res;
    } catch (e) {
      return json({ error: e.message || 'Fehler' }, 500, cors);
    }
  },
  async scheduled(_event, env, ctx) {
    ctx.waitUntil(pruefeQuellen(env));
  },
};
