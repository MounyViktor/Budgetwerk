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

1. Jeder geschäftliche Beleg wird zeitnah, spätestens innerhalb von 3 Tagen nach Erhalt, im Bereich „Geschäftlich“ abgelegt.
2. Papierbelege werden nach Abschnitt 3 (Ersetzendes Scannen) erfasst. Kassenzettel möglichst sofort, sie verblassen.
3. Elektronisch erhaltene Rechnungen werden als Originaldatei abgelegt. E-Rechnungen (XRechnung als XML, ZUGFeRD als PDF) werden unverändert im Originalformat gespeichert.
4. Ausgangsrechnungen erzeugt die App mit fortlaufender Nummer. Korrektur nur durch Stornorechnung mit eigener Nummer.
5. Falsch abgelegte Belege werden mit Grund storniert, nicht gelöscht.
6. Private Unterlagen liegen getrennt im Bereich „Privat“ und sind nicht Teil dieser Dokumentation.

## 3. Ersetzendes Scannen

1. Erfasst werden alle geschäftlichen Papierbelege, mit der Kamera des Smartphones ([Gerät bitte ergänzen]) in Aktenwerk. Zuständig: ${who}.
2. Jede Seite wird vollständig und in Farbe aufgenommen, die Rückseite dann, wenn sie Angaben enthält. Lange Belege werden in mehreren Aufnahmen erfasst.
3. Die App speichert ein PDF (zugeschnitten, begradigt, je nach Einstellung aufgehellt) und zusätzlich je Seite die ganze Aufnahme ohne Zuschnitt und Filter
   als JPEG, längste Seite höchstens 2600 Bildpunkte. Standort- und Kameradaten werden dabei entfernt.
4. Vor dem Ablegen wird der Scan am Bildschirm mit dem Papier verglichen: vollständig, lesbar, richtige Angaben. Ohne diese Bestätigung nimmt die App
   den Scan nicht an. Der Zeitpunkt steht beim Dokument und im Protokoll. Ist der Scan schlecht, wird neu gescannt.
5. Das Papier wird frühestens vernichtet, wenn der Scan bestätigt und die Übertragung nach Dropbox geprüft ist: [Frist bitte ergänzen, z. B. „nach 3 Monaten“].
6. Nicht vernichtet werden: unterschriebene Verträge, notarielle Urkunden, Zollunterlagen, Jahresabschlüsse, Fahrzeugpapiere, Belege mit Garantie
   und Belege, die auf dem Scan nicht vollständig lesbar sind.
7. Altbestand: Belege aus der Zeit vor Einführung dieses Ablaufs wurden vom [Datum bitte ergänzen] bis [Datum bitte ergänzen] nachträglich gescannt.
   Bis dahin wurden sie in Papierform aufbewahrt: [Ort bitte ergänzen]. Das Datum des Belegs und der Zeitpunkt des Scans sind getrennt gespeichert.

## 4. Technik

- Speicherung im Browser-Speicher des Geräts (IndexedDB). Jeder Schreibzugriff läuft über eine zentrale Programmstelle.
- Jede Datei erhält beim Ablegen eine SHA-256-Prüfsumme. Dateien geschäftlicher Dokumente können in der App weder ersetzt noch gelöscht werden.
- Änderungen an den Angaben stehen mit altem und neuem Stand im Protokoll. Das Protokoll ist eine Hash-Kette:
  Wird ein Eintrag verändert, gelöscht oder eingeschoben, meldet die Integritätsprüfung das.
- Grenzen: Der Schutz wirkt innerhalb der App. Wer die App oder ihre Daten löscht, umgeht ihn. Deshalb sind Sicherungen
  außerhalb des Geräts und der notierte Kontrollwert notwendig.

## 5. Sicherung und Aufbewahrung

- Laufende Sicherung in Dropbox (App-Ordner), sofern verbunden: [bitte ergänzen: ja/nein]. Jedes Dokument liegt dort als eigene Datei, dazu Angaben und Protokoll in data.json.
  Die App überschreibt und löscht geschäftliche Dokumente dort nicht.
- Zusätzliche Sicherung als ZIP-Datei: [bitte ergänzen, wie oft und wohin, z. B. monatlich in iCloud Drive]. Sie ist auch ohne App lesbar.
- Rechnungen und Buchungsbelege 8 Jahre, Aufzeichnungen 10 Jahre, jeweils ab Ende des Kalenderjahres (§ 147 AO, § 14b UStG).
- Für die Finanzverwaltung: Mehr → Archiv und Prüfung → Jahres-Export.

## 6. Kontrolle

- Integritätsprüfung mindestens [bitte ergänzen, z. B. monatlich]; Kontrollwert notieren: [bitte ergänzen, wo].
`;
}
