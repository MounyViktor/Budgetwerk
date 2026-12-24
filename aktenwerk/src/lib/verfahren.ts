// Vorlage für die Verfahrensdokumentation (GoBD Rz. 151 ff.). [bitte ergänzen] kann nur der Unternehmer selbst ausfüllen.
import { dateTime } from "./format";
import type { Settings } from "./types";

export function verfahrensdokumentation(s: Settings): string {
  const who = s.owner_name || "[Name bitte ergänzen]";
  return `# Verfahrensdokumentation – Belegablage mit Aktenwerk

Stand: ${dateTime(new Date())}

Unternehmen: ${s.business_name || who}
Inhaber: ${who}
Anschrift: ${[s.street, `${s.zip} ${s.city}`.trim()].filter(Boolean).join(", ") || "[bitte ergänzen]"}
Steuernummer: ${s.tax_number || "[bitte ergänzen]"}

## 1. Allgemeines

- Kleinunternehmer nach § 19 UStG, Gewinnermittlung durch Einnahmenüberschussrechnung (§ 4 Abs. 3 EStG).
- Zuständig für Erfassung, Ablage und Kontrolle: ${who}.
- Eingesetzte Systeme: Aktenwerk (Belege, Rechnungen, Verträge) und Teilewerk (Lager und Verkäufe, keine Belegablage).
  Rechnungen und Belege aus der Zeit davor wurden aus Teilewerk unverändert mit Prüfsummen übernommen; das alte Protokoll liegt als Datei in der Ablage.

## 2. Ablauf

1. Jeder geschäftliche Beleg wird zeitnah, spätestens [bitte ergänzen, z. B. innerhalb von 10 Tagen], im Bereich „Geschäftlich“ abgelegt.
2. Papierbelege werden vollständig gescannt (alle Seiten). Danach wird geprüft, ob alles lesbar ist. Kassenzettel sofort, sie verblassen.
3. Elektronisch erhaltene Rechnungen werden als Originaldatei abgelegt. E-Rechnungen (XRechnung als XML, ZUGFeRD als PDF) werden unverändert im Originalformat gespeichert.
4. Papierbelege nach dem Scannen: [bitte ergänzen, z. B. „werden je Jahr in einem Ordner aufbewahrt“].
5. Ausgangsrechnungen erzeugt die App mit fortlaufender Nummer. Korrektur nur durch Stornorechnung mit eigener Nummer.
6. Falsch abgelegte Belege werden mit Grund storniert, nicht gelöscht.
7. Private Unterlagen liegen getrennt im Bereich „Privat“ und sind nicht Teil dieser Dokumentation.

## 3. Technik

- Speicherung im Browser-Speicher des Geräts (IndexedDB). Jeder Schreibzugriff läuft über eine zentrale Programmstelle.
- Jede Datei erhält beim Ablegen eine SHA-256-Prüfsumme. Dateien geschäftlicher Dokumente können in der App weder ersetzt noch gelöscht werden.
- Änderungen an den Angaben stehen mit altem und neuem Stand im Protokoll. Das Protokoll ist eine Hash-Kette:
  Wird ein Eintrag verändert, gelöscht oder eingeschoben, meldet die Integritätsprüfung das.
- Grenzen: Der Schutz wirkt innerhalb der App. Wer die App oder ihre Daten löscht, umgeht ihn. Deshalb sind Sicherungen
  außerhalb des Geräts und der notierte Kontrollwert notwendig.

## 4. Sicherung und Aufbewahrung

- Laufende Sicherung in Dropbox (App-Ordner), sofern verbunden: [bitte ergänzen: ja/nein]. Jedes Dokument liegt dort als eigene Datei, dazu Angaben und Protokoll in data.json.
  Die App überschreibt und löscht geschäftliche Dokumente dort nicht.
- Zusätzliche Sicherung als ZIP-Datei: [bitte ergänzen, wie oft und wohin, z. B. monatlich in iCloud Drive]. Sie ist auch ohne App lesbar.
- Rechnungen und Buchungsbelege 8 Jahre, Aufzeichnungen 10 Jahre, jeweils ab Ende des Kalenderjahres (§ 147 AO, § 14b UStG).
- Für die Finanzverwaltung: Mehr → Archiv und Prüfung → Jahres-Export.

## 5. Kontrolle

- Integritätsprüfung mindestens [bitte ergänzen, z. B. monatlich]; Kontrollwert notieren: [bitte ergänzen, wo].
`;
}
