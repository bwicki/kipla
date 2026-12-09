/* WPA KIPla Indexer — Musterverwaltung. © 2026 Balthasar Wicki, Wicki Aero GmbH. Siehe LICENSE.
 * Meldungen bleiben im Feld «Meldungen» stehen und sind kopierbar. */
(() => {
  const C = window.KIPLA_CONFIG, app = document.getElementById('app'), logEl = document.getElementById('log');
  document.getElementById('ver').textContent = 'v' + C.version;
  const KEY = 'kipla.session';
  let token = null;
  try { const s = JSON.parse(sessionStorage.getItem(KEY) || 'null'); if (s && s.bis > Date.now()) token = s.token; } catch { /* ohne Speicher: Anmeldung pro Seitenaufruf */ }
  const log = (t, bad) => { const z = `${new Date().toLocaleTimeString('de-CH')}  ${bad ? 'FEHLER  ' : ''}${t}\n`; logEl.textContent = z + logEl.textContent; };
  const el = (tag, props = {}, ...kids) => { const e = Object.assign(document.createElement(tag), props); e.append(...kids.filter((k) => k != null)); return e; };
  const dt = (s) => (s ? String(s).slice(0, 16).replace('T', ' ') : '–');

  async function api(path, method = 'GET', body) {
    const r = await fetch(C.apiBase + path, { method, headers: { 'Content-Type': 'application/json', ...(token ? { Authorization: 'Bearer ' + token } : {}) }, body: body ? JSON.stringify(body) : undefined });
    const d = await r.json().catch(() => ({}));
    if (r.status === 401 && path !== '/api/admin/login') { token = null; try { sessionStorage.removeItem(KEY); } catch { /* */ } showLogin(); throw new Error('Sitzung abgelaufen, bitte neu anmelden'); }
    if (!r.ok) throw new Error(d.error || `HTTP ${r.status}`);
    return d;
  }
  const run = (btn, fn) => async () => { btn.disabled = true; try { await fn(); } catch (e) { log(String(e.message || e), true); } finally { btn.disabled = false; } };

  function showLogin() {
    const pw = el('input', { type: 'password', placeholder: 'Kennwort', autocomplete: 'current-password' });
    const b = el('button', { className: 'primary', textContent: 'Anmelden' });
    b.onclick = run(b, async () => {
      const d = await api('/api/admin/login', 'POST', { password: pw.value });
      token = d.token; try { sessionStorage.setItem(KEY, JSON.stringify({ token, bis: d.gueltigBis })); } catch { /* */ }
      log('Angemeldet'); await load();
    });
    pw.onkeydown = (e) => { if (e.key === 'Enter') b.click(); };
    app.replaceChildren(el('div', { className: 'card' }, el('p', { textContent: C.apiBase ? 'Anmeldung mit dem Kennwort der Verwaltung.' : 'Der Worker ist noch nicht eingerichtet (js/config.js, apiBase).' }), el('div', { className: 'row' }, pw, b)));
    if (C.apiBase) pw.focus();
  }

  async function load() {
    const s = await api('/api/admin/state');
    const out = [];

    // Aktuelle Version
    const a = s.aktuell;
    const up = el('input', { type: 'file', accept: '.json,application/json' });
    const ver = el('input', { type: 'text', placeholder: 'Version (leer = automatisch)', size: 26 });
    const bUp = el('button', { textContent: 'Hochladen und freigeben' });
    bUp.onclick = run(bUp, async () => {
      if (!up.files[0]) throw new Error('Keine Datei gewählt');
      const datei = JSON.parse(await up.files[0].text());
      const d = await api('/api/admin/upload', 'POST', { datei, version: ver.value });
      log(`Musterdatei ${d.aktuell.version} freigegeben (${d.aktuell.anzahl} Muster)`); await load();
    });
    const bDl = el('button', { textContent: 'Freigegebene Datei herunterladen' });
    bDl.onclick = run(bDl, async () => {
      const r = await fetch(C.apiBase + '/api/muster/current', { headers: { Authorization: 'Bearer ' + token } });
      if (!r.ok) throw new Error((await r.json().catch(() => ({}))).error || `HTTP ${r.status}`);
      const url = URL.createObjectURL(await r.blob());
      const l = el('a', { href: url, download: `kipla-muster_v${a.version}.json` }); document.body.append(l); l.click(); l.remove(); URL.revokeObjectURL(url);
      log(`Musterdatei ${a.version} heruntergeladen`);
    });
    out.push(el('h2', { textContent: 'Freigegebene Musterdatei' }), el('div', { className: 'card' },
      a ? el('p', {}, el('b', { textContent: `Version ${a.version}` }), ` · ${a.anzahl} Muster · freigegeben ${dt(a.freigegeben)} UTC · ${a.herkunft || ''}`)
        : el('p', { textContent: 'Noch keine Musterdatei freigegeben. Den Startbestand aus dem Projektordner (02_Muster, JSON-Datei) hier hochladen.' }),
      a ? el('div', { className: 'row' }, bDl) : null,
      el('div', { className: 'row' }, up, ver, bUp),
      el('p', { className: 'small', textContent: 'Hochladen ersetzt die freigegebene Datei durch eine neue Version. Frühere Versionen bleiben gespeichert. Die Musterdatei liegt nur im Worker und ist nur mit Anmeldung oder mit dem Schlüssel der Anwendung lesbar.' })));

    // Vorschlag
    const v = s.vorschlag;
    out.push(el('h2', { textContent: 'Änderungsvorschlag' }));
    if (!v) out.push(el('div', { className: 'card' }, el('p', { textContent: 'Kein offener Vorschlag.' })));
    else {
      const boxes = [];
      const list = el('div', { className: 'list' }, ...v.eintraege.map((e) => {
        const cb = el('input', { type: 'checkbox', value: e.key }); boxes.push(cb);
        return el('label', {}, cb, el('span', {}, el('span', { className: 'tag ' + (e.art === 'neu' ? 'ok' : 'bad'), textContent: e.art }), el('span', { className: 'tag', textContent: `${e.quelle} · ${e.sprache} · ${e.typ}` }), el('code', { textContent: e.muster }),
          e.art === 'entfallen' && e.weitereQuellen && e.weitereQuellen.length ? el('span', { className: 'small', textContent: `  bleibt wegen ${e.weitereQuellen.join(', ')}` }) : null));
      }));
      const bAll = el('button', { textContent: 'Alle wählen' }); bAll.onclick = () => boxes.forEach((b) => { b.checked = true; });
      const bNone = el('button', { textContent: 'Keine' }); bNone.onclick = () => boxes.forEach((b) => { b.checked = false; });
      const bOk = el('button', { className: 'primary', textContent: 'Gewählte übernehmen und neue Version freigeben' });
      bOk.onclick = run(bOk, async () => {
        const annehmen = boxes.filter((b) => b.checked).map((b) => b.value);
        const d = await api('/api/admin/decide', 'POST', { annehmen });
        log(d.geaendert ? `${d.geaendert} Änderungen übernommen, Version ${d.aktuell.version} freigegeben` : 'Nichts gewählt, Vorschlag geschlossen'); await load();
      });
      const bNo = el('button', { textContent: 'Vorschlag verwerfen' });
      bNo.onclick = run(bNo, async () => { await api('/api/admin/discard', 'POST', {}); log('Vorschlag verworfen'); await load(); });
      out.push(el('div', { className: 'card' },
        el('p', { textContent: `Erstellt ${dt(v.erstellt)} UTC, bezogen auf Version ${v.basis || '–'}. ${v.eintraege.length} Einträge, ${v.hinweise.length} Hinweise.` }),
        ...v.hinweise.map((h) => el('p', {}, el('span', { className: 'tag', textContent: h.quelle }), `${h.name}: ${h.text} `, el('a', { href: h.link, target: '_blank', rel: 'noopener', textContent: 'Änderungen ansehen' }))),
        v.eintraege.length ? list : null,
        el('div', { className: 'row' }, v.eintraege.length ? bAll : null, v.eintraege.length ? bNone : null, bOk, bNo),
        el('p', { className: 'small', textContent: 'Neue Muster erhalten kein Gewicht und den Status «neu, nicht geeicht». Hinweise zu Quellen ohne Liste verlangen eine Durchsicht von Hand; die überarbeitete Musterdatei wird danach oben hochgeladen.' })));
    }

    // Quellen
    const bCheck = el('button', { textContent: 'Quellen jetzt prüfen' });
    bCheck.onclick = run(bCheck, async () => { const d = await api('/api/admin/check', 'POST', {}); log(`Quellen geprüft: ${d.eintraege} Einträge, ${d.hinweise} Hinweise, ${d.fehler.length} Fehler` + d.fehler.map((f) => `\n  ${f.quelle}: ${f.text}`).join('')); await load(); });
    const tq = el('table', {}, el('tr', {}, ...['Nr.', 'Quelle', 'Prüfung', 'Stand der Quelle', 'Zuletzt geprüft', 'Fehler'].map((h) => el('th', { textContent: h }))),
      ...s.quellen.map((q) => el('tr', {}, el('td', { textContent: q.id }), el('td', { textContent: q.name }), el('td', { textContent: q.art === 'liste' ? 'Differenz' : 'nur Stand' }), el('td', { textContent: q.marke ? `${dt(q.datum)} (${String(q.marke).slice(0, 10)})` : '–' }), el('td', { textContent: dt(q.geprueft) }), el('td', { className: 'bad', textContent: q.fehler || '' }))));
    out.push(el('h2', { textContent: 'Quellen' }), el('div', { className: 'card' }, tq, el('div', { className: 'row' }, bCheck),
      el('p', { className: 'small', textContent: `Geplanter Lauf: am 3. jedes Monats. Benachrichtigung per E-Mail: ${s.mail.aktiv ? 'ein, an ' + s.mail.an : 'aus'}${s.mail.fehler ? ' · letzter Versandfehler ' + dt(s.mail.fehler.zeit) + ': ' + s.mail.fehler.text : ''}` })));

    // Versionen
    const tv = el('table', {}, el('tr', {}, ...['Version', 'Muster', 'Freigegeben (UTC)', 'Herkunft', ''].map((h) => el('th', { textContent: h }))),
      ...[...s.versionen].reverse().map((x) => {
        const b = el('button', { textContent: 'Wieder freigeben' }); b.disabled = !!(a && a.version === x.version);
        b.onclick = run(b, async () => { await api('/api/admin/rollback', 'POST', { version: x.version }); log(`Version ${x.version} wieder freigegeben`); await load(); });
        return el('tr', {}, el('td', { textContent: x.version }), el('td', { textContent: String(x.anzahl) }), el('td', { textContent: dt(x.freigegeben) }), el('td', { textContent: x.herkunft || '' }), el('td', {}, b));
      }));
    out.push(el('h2', { textContent: 'Versionen' }), el('div', { className: 'card' }, s.versionen.length ? tv : el('p', { textContent: 'Noch keine Version.' })));
    app.replaceChildren(...out);
  }

  if (token) load().catch((e) => { log(String(e.message || e), true); showLogin(); }); else showLogin();
})();
