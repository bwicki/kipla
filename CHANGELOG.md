# Changelog

## 0.2.0 — 2026-12-09 · Musterdatei nicht öffentlich

* **Schlüsselschutz:** `GET /api/muster/version` und `/api/muster/current` verlangen die Kopfzeile `X-KIPla-Key`
  (Secret `APP_KEY`) oder eine Verwaltungssitzung.
* **Repository ohne Musterdatei:** Der Startbestand wird in der Verwaltung hochgeladen; die öffentliche Seite zeigt keine Daten mehr.
* **Verwaltung:** «Freigegebene Datei herunterladen».
* **Benachrichtigung per E-Mail:** zurückgestellt (DNS-Zone nicht bei Cloudflare).

## 0.1.0 — 2026-12-09 · Erste Fassung (nicht veröffentlicht)

* **Worker:** Beobachtung von fünf Quellen (zwei mit Differenz, drei nur Stand), Änderungsvorschlag, Freigabe,
  Versionen mit Rückkehr, Anmeldung mit Kennwort und Sperre nach fünf Fehlversuchen.
* **Verwaltung:** Quellen prüfen, Vorschlag entscheiden, Datei hochladen.
