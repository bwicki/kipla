# WPA KIPla Indexer — Musterverwaltung

**App 0.2.0 · README Dok. 261209-02**

Beobachtet die öffentlichen Quellen für KI-Sprachmuster und stellt die freigegebene Musterdatei bereit, die der
WPA KIPla Indexer (lokale Anwendung von Wicki Partners AG) beim Start abruft. Der Worker erhält nie Dokumente
oder Texte aus der Kanzlei; die Anwendung lädt nur herunter. **Die Musterdatei ist nicht öffentlich** und liegt nicht
in diesem Repository, sondern nur im Speicher des Workers.

**Live:** https://kipla.wicki.aero · **Verwaltung:** https://kipla.wicki.aero/admin.html · **Repository:** https://github.com/bwicki/kipla
**Stack:** HTML/CSS/JS ohne Build-Schritt (GitHub Pages) + Cloudflare Worker mit KV, gleiche Bauart wie `bwicki/pax`.

> **Die Muster sind Hinweise.** Ein einzelnes Muster belegt keine KI-Herkunft; erst die Häufung ist ein Hinweis.
> Die Gewichte der Muster stammen aus der Lernphase der Anwendung, nicht aus diesem Worker.

---

## Was der Worker tut

| Baustein | Funktion |
|---|---|
| Beobachtung | Geplanter Lauf am 3. jedes Monats (04:23 UTC) und auf Knopfdruck in der Verwaltung |
| Vorschlag | Neue und entfallene Muster sowie Hinweise auf Quellen mit neuem Stand |
| Freigabe | In der Verwaltung; ohne Freigabe ändert sich an der Musterdatei nichts |
| Bereitstellung | `GET /api/muster/version` und `GET /api/muster/current`, nur mit dem Schlüssel der Anwendung |
| Benachrichtigung | E-Mail bei einem neuen Vorschlag: vorbereitet, zurzeit nicht möglich (siehe unten) |

## Quellen

| Nr. | Quelle | Prüfung |
|---|---|---|
| Q1 | Wikipedia: Signs of AI writing | nur Stand (neue Revision); Durchsicht von Hand über den Diff-Link |
| Q2 | Kobak et al., `excess_words.csv` | Differenz: Stilwörter gegen die freigegebene Datei |
| Q3 | Juzek & Ward, `tjuzek/delve` | nur Stand (neuer Commit) |
| Q4 | Juzek, `tjuzek/ai-34-languages` | nur Stand (neuer Commit); einzige Korpus-Quelle für Deutsch |
| Q5 | Paech, `regex_not_x_but_y.json` | Differenz: Suchmuster gegen die freigegebene Datei |

Q6 bis Q8 der Musterdatei (Reinhart et al., natural-writing, Shaib et al.) sind Publikationen bzw. eigene
Bestände ohne laufenden Stand und werden nicht beobachtet.

Bei Q1, Q3 und Q4 meldet der Worker nur, dass sich etwas geändert hat. Die Muster daraus werden von Hand
nachgeführt; die überarbeitete Datei wird in der Verwaltung hochgeladen.

## Verwaltung

Anmeldung mit dem Kennwort aus dem Secret `ADMIN_PASSWORD` (nach fünf Fehlversuchen 15 Minuten gesperrt, Sitzung 12 Stunden).

1. **Startbestand hochladen** (einmalig): die JSON-Datei der Kandidatenliste aus dem Projektordner (`02_Muster`) wählen,
   «Hochladen und freigeben».
2. **Quellen jetzt prüfen**: setzt den Grundstand der Quellen. Beim ersten Lauf entsteht kein Vorschlag.
3. **Änderungsvorschlag**: Einträge anhaken, «Gewählte übernehmen und neue Version freigeben». Neue Muster erhalten
   kein Gewicht und den Status «neu, nicht geeicht».
4. **Hochladen und freigeben**: ersetzt die Datei durch eine von Hand überarbeitete Fassung.
5. **Versionen**: jede frühere Version lässt sich wieder freigeben.
6. **Freigegebene Datei herunterladen**: holt die aktuelle Datei als Grundlage für eine Überarbeitung von Hand.

Meldungen bleiben unten stehen und sind kopierbar.

## Musterdatei

Schema `kipla-muster/1`. Version im Format `JJJJ.MM.n`, unabhängig von der Version der Anwendung.

```json
{ "schema": "kipla-muster/1", "version": "2026.12.1", "stand": "2026-12-09",
  "quellen": [ { "id": "Q1", "titel": "…", "url": "…", "lizenz": "…" } ],
  "muster":  [ { "id": "M0001", "sprache": "EN", "typ": "wendung", "muster": "stands as",
                 "kategorie": "…", "quellen": ["Q1"], "anzahl_quellen": 1,
                 "kennzahl": "", "hinweis": "", "gewicht": null, "status": "Kandidat" } ] }
```

Typen: `wort`, `wendung`, `regex`, `struktur`, `format`. Sprachen: `DE`, `EN`, `EN/DE`.

## Abruf durch die Anwendung

```
GET <Worker>/api/muster/version   Kopfzeile X-KIPla-Key: <APP_KEY>   → { version, stand, anzahl, sha256, freigegeben }
GET <Worker>/api/muster/current   Kopfzeile X-KIPla-Key: <APP_KEY>   → Musterdatei
```

Ohne gültigen Schlüssel antwortet der Worker mit 401. Die Anwendung vergleicht die Version mit ihrer lokalen Kopie,
lädt bei Bedarf die Datei und prüft die Prüfsumme. Ohne Verbindung arbeitet sie mit der letzten lokalen Kopie.

Der Schlüssel liegt im Installationspaket der Anwendung, das nur intern verteilt wird. Er hält die Musterdatei von
der Öffentlichkeit fern; wer das Installationspaket besitzt, kann sie lesen. Bei Bedarf wird der Schlüssel ersetzt
(Secret `APP_KEY` ändern, «Setup worker» ausführen, neues Installationspaket verteilen).

## Einrichtung (einmalig, im Browser)

1. Repository-Secrets anlegen (Settings → Secrets and variables → Actions):
   `CLOUDFLARE_API_TOKEN`, `CLOUDFLARE_ACCOUNT_ID` (dieselben wie bei `bwicki/pax`), `SESSION_SECRET` (≥ 32 Zeichen), `ADMIN_PASSWORD` (≥ 6 Zeichen), `APP_KEY` (≥ 24 Zeichen).
2. GitHub Pages einschalten (Settings → Pages → Branch `main`, Ordner `/`); die Datei `CNAME` setzt `kipla.wicki.aero`.
3. Actions → **Setup worker** → Run workflow (Vorgaben belassen).
4. https://kipla.wicki.aero/admin.html öffnen, anmelden, Schritte 1 und 2 der Verwaltung ausführen.

DNS: `kipla.wicki.aero` zeigt als CNAME auf `bwicki.github.io` (Zone bei united domains).

Der KV-Namespace `kipla` besteht bereits; seine ID steht in `worker/wrangler.toml`.

## Benachrichtigung per E-Mail

Vorbereitet, zurzeit ausgeschaltet. Der Worker würde die Meldung über die Cloudflare-Bindung `send_email` verschicken.
Cloudflare verlangt dafür eine Absender-Domain mit Cloudflare-DNS und eingeschaltetem Email Routing. Die Zone
`wicki.aero` liegt bei united domains; dieser Weg steht deshalb nicht offen. Möglich wären später eine eigene Domain
bei Cloudflare nur für den Versand oder ein externer Maildienst. Bis dahin stehen offene Vorschläge in der Verwaltung.

## Tests

`node test/worker.test.mjs` prüft Anmeldung, Sperre, Hochladen, Quellenprüfung, Vorschlag, Entscheid und Rückkehr
zu einer früheren Version sowie den Schlüsselschutz ohne Netz (KV und Quellen sind nachgebildet). Der Deploy-Workflow führt die Tests vor
jedem Deploy aus.

## Lizenz

Siehe `LICENSE` (Quelltext zur Einsicht). Die Musterdateien sind nicht Teil des Repositorys.
