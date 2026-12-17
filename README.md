# Budgetwerk

Budgetplaner als Offline-Web-App fürs iPhone – gleicher Aufbau wie Teilewerk.
Keine Bankverbindung: Konten werden von Hand angelegt, alle Daten bleiben auf dem Gerät (IndexedDB).

## Was die App kann

- **Konten** bei Sparkasse, Revolut, Advanzia, ING, Bargeld oder einer anderen Bank anlegen, Guthaben eintragen, ein- und auszahlen, umbuchen.
- **Fix:** Gehalt (mit Konto und Tag) und monatliche Fixkosten nach Kategorien. Daraus ergibt sich, was frei verfügbar ist.
  „Monat buchen“ schreibt Gehalt und Fixkosten einmal pro Monat auf die Kontostände.
- **Planen:** Das freie Geld auf Posten (Lebensmittel, Tanken …) und Sparraten verteilen. Ausgaben je Posten erfassen,
  Sparrate per Knopf aufs Sparkonto umbuchen. Vormonat übernehmen.
- **Bargeld:** Geldbeutel mit Schnellbeträgen, Ausgaben optional einem Planposten zuordnen, Abhebungen vom Girokonto.
- **Aufgaben und Tagesablauf:** Aufgaben mit Datum, Dauer, Priorität, Projekt, Wiederholung, Unteraufgaben und Notizen.
  Der Tagesablauf plant die Aufgaben eines Tages hintereinander ab einer Startzeit (oder ab jetzt) und zeigt Beginn,
  Ende und wann alles fertig ist. Reihenfolge per ▲▼, Pausen per Knopf. Kein Kalender – Termine bleiben im Apple-Kalender.
  Schnelleingabe versteht z. B. „Wäsche morgen 45min !! #Haushalt“. Fokus-Timer zählt die gearbeitete Zeit.
- **Rückgängig:** Ausgaben, Ein-/Auszahlungen, Bargeld und Sparraten lassen sich direkt im Hinweis oder am Planposten zurücknehmen.
- **Sicherung** für Budgetwerk und Teilewerk zusammen als eine ZIP-Datei (`budgetwerk.json` + `teilewerk.zip`).
  Ältere Budgetwerk-JSON- und Teilewerk-ZIP-Sicherungen lassen sich weiter einspielen. Teilewerk wird nur in ein leeres Teilewerk eingespielt.
- **PC und Handy abgleichen** über den eigenen Dropbox-App-Ordner (Mehr → „PC und Handy abgleichen“):
  Eine einzige Datei `budgetwerk-teilewerk.zip` (zugleich eine vollständige Sicherung) wird automatisch hoch- und heruntergeladen.
  Wurden auf zwei Geräten verschiedene Teile geändert, führt die App das still zusammen; wurde derselbe Teil auf beiden geändert,
  fragt sie, welcher Stand gilt. Beim Tippen wird höchstens alle 3 Minuten hochgeladen, beim Schließen sofort.
  Die alten Dateien `budgetwerk.json` und `teilewerk.zip` werden beim ersten Start einmal gelesen und danach nicht mehr gebraucht. Teilewerk wird nur ersetzt, wenn der neue Stand alle Rechnungen von hier enthält.
- **Gehaltsrechnung:** Einnahmen − Fixkosten − Sparen − Kreditkarte aus dem Vormonat − Ausgaben vom Konto = übrig.
  Was diesen Monat per Kreditkarte bezahlt wird, erscheint im Folgemonat als „Kreditkarte aus Vormonat“.
- **Handy und PC:** Am Handy fünf Reiter unten (Start, Planen, Aufgaben, Teilewerk, Mehr).
  Am PC (ab 1024 px) eine Leiste oben und eine Übersicht im Raster mit Aufgaben, Konten, Verlauf, Gehaltsrechnung und Teilewerk.
- Animationen: zählende Beträge, Ring-Diagramm, kippende Kontokarten mit Glanz, Blätter von unten, Konfetti beim Sparen.
  Mit „Bewegung reduzieren“ in iOS werden sie abgeschaltet.

## Teilewerk in Budgetwerk

Teilewerk ist ein Bereich von Budgetwerk (eigener Reiter, Adressen `#/teilewerk/…`),
mit Budgetwerks Navigation und Design. Der Quellcode kommt beim Build aus dem Repo MounyViktor/Teilewerk
(`teilewerk/`, nicht eingecheckt); eingebunden werden `TeilewerkContent` und `themes/werkstatt.css`.
Teilewerk nutzt seine eigene Datenbank im Browser, getrennt von Budgetwerk. Das GoBD-Archiv von Teilewerk (Prüfsummen, Hash-Kette, Prüfer-Export) liegt unter Teilewerk → Mehr → Archiv und Prüfung (`#/teilewerk/archiv`). Gebaut wird bei jedem Push und täglich.
Lokal: `git clone https://github.com/MounyViktor/Teilewerk.git teilewerk` und `teilewerk/public/form-logo.png` nach `public/` kopieren.
Das runde Logo (`public/logo-rund.png`) liegt schwarz-weiß in Budgetwerk.

## Erinnerungen (8 und 14 Uhr)

Ein kleiner Cloudflare Worker (`worker/`) schickt Web-Push-Mitteilungen, wenn für den Tag noch Aufgaben offen sind.
Die App meldet ihm nur die Anzahl offener Aufgaben pro Tag. Einrichtung: Im GitHub-Repo unter
Settings → Secrets and variables → Actions die Secrets `CLOUDFLARE_API_TOKEN` (Vorlage „Edit Cloudflare Workers“) und
`CLOUDFLARE_ACCOUNT_ID` anlegen, dann den Build neu starten. Der Build legt KV-Speicher und Worker selbst an und
trägt die Adresse in die App ein. Auf dem iPhone: Budgetwerk vom Home-Bildschirm öffnen (iOS 16.4+) → Mehr → Erinnerungen.

## Bank-Logos

Die Banken erscheinen als farbige Abzeichen in den Markenfarben. Echte Logos lassen sich einsetzen:
Datei nach `public/banks/` legen (z. B. `sparkasse.svg`) und in `src/lib/banks.ts` bei der Bank `logo: "banks/sparkasse.svg"` eintragen.
Logos sind Marken der jeweiligen Banken – nur verwenden, wenn die Nutzung erlaubt ist (privat meist unproblematisch).

## Veröffentlichen (GitHub Pages)

Jeder Push auf `main` baut die App über GitHub Actions (`.github/workflows/deploy.yml`) und veröffentlicht sie unter
<https://mounyviktor.github.io/Budgetwerk/>.
Einmalig nötig: Settings → Pages → Source **GitHub Actions**.
GitHub Pages aus einem privaten Repo braucht GitHub Pro.
Die Adresse dauerhaft behalten – der Speicher auf dem iPhone gehört zur Adresse.

Auf dem iPhone: Adresse in Safari öffnen → Teilen → „Zum Home-Bildschirm“ und Budgetwerk danach nur über das Icon öffnen.

## Entwicklung

| Befehl | Zweck |
|---|---|
| `npm run dev` | Entwicklungsserver |
| `npm test` | Tests der Rechenregeln und Buchungen |
| `npm run build` | Typprüfung und Build nach `dist` |

Technik: React, Vite, TypeScript, IndexedDB, `vite-plugin-pwa` (Offline-Betrieb), Archivo als Schrift.
Regeln in `src/lib/budget.ts`, Speichern in `src/lib/store.ts`.
