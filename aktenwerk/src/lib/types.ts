import type { InvoiceSnapshot } from "./invoice-pdf";

export type Area = "geschaeft" | "privat";
export const AREA_LABEL: Record<Area, string> = { geschaeft: "Geschäftlich", privat: "Privat" };

export interface Category { id: string; label: string; one: string; icon: string; /** Buchungsbeleg: 8 Jahre aufbewahren */ beleg?: boolean }

export const CATEGORIES: Record<Area, Category[]> = {
  geschaeft: [
    { id: "rechnung_aus", label: "Ausgangsrechnungen", one: "Rechnung", icon: "🧾", beleg: true },
    { id: "rechnung_ein", label: "Eingangsrechnungen und Belege", one: "Beleg", icon: "🛒", beleg: true },
    { id: "gew_belehrung", label: "Gewährleistungsbelehrungen", one: "Gewährleistungsbelehrung", icon: "📋" },
    { id: "gew_verkuerzung", label: "Gewährleistungsverkürzungen", one: "Gewährleistungsverkürzung", icon: "✍️" },
    { id: "kaufvertrag", label: "Kaufverträge (Verkauf)", one: "Kaufvertrag", icon: "🤝", beleg: true },
    { id: "ankauf", label: "Ankaufbelege", one: "Ankaufbeleg", icon: "🛵", beleg: true },
    { id: "nachweis", label: "Nachweise und Chats", one: "Nachweis", icon: "💬" },
    { id: "vertrag", label: "Verträge und Versicherungen", one: "Vertrag", icon: "📑" },
    { id: "behoerde", label: "Finanzamt und Behörden", one: "Schreiben", icon: "🏛️" },
    { id: "bank", label: "Bank", one: "Kontoauszug", icon: "🏦", beleg: true },
    { id: "sonstiges", label: "Sonstiges", one: "Dokument", icon: "📁" },
  ],
  privat: [
    { id: "rechnung", label: "Rechnungen und Garantien", one: "Rechnung", icon: "🧾" },
    { id: "vertrag", label: "Verträge", one: "Vertrag", icon: "📑" },
    { id: "versicherung", label: "Versicherungen", one: "Versicherung", icon: "☂️" },
    { id: "arbeit", label: "Arbeit und Ausbildung", one: "Unterlage", icon: "💼" },
    { id: "steuer", label: "Steuer und Behörden", one: "Schreiben", icon: "🏛️" },
    { id: "bank", label: "Bank", one: "Kontoauszug", icon: "🏦" },
    { id: "wohnen", label: "Wohnen", one: "Unterlage", icon: "🏠" },
    { id: "auto", label: "Auto und Roller", one: "Unterlage", icon: "🚗" },
    { id: "gesundheit", label: "Gesundheit", one: "Unterlage", icon: "🩺" },
    { id: "ausweis", label: "Ausweise und Urkunden", one: "Urkunde", icon: "🪪" },
    { id: "sonstiges", label: "Sonstiges", one: "Dokument", icon: "📁" },
  ],
};
export const category = (area: Area, id: string): Category =>
  CATEGORIES[area].find((c) => c.id === id) ?? CATEGORIES[area][CATEGORIES[area].length - 1];

/** Angaben zu einem Dokument. Die Datei selbst liegt getrennt in `files`, damit Listen schnell bleiben. */
export interface Doc {
  id: number;
  area: Area;
  category: string;
  title: string;
  /** Kunde, Laden, Vertragspartner … */
  partner: string;
  date: string; // YYYY-MM-DD
  amount_cents: number | null;
  /** Rechnungs- oder Belegnummer */
  number: string;
  note: string;
  file_name: string;
  type: string;
  size: number;
  sha256: string;
  source: "scan" | "datei" | "erstellt" | "teilewerk";
  thumb?: ArrayBuffer;
  /** Ersetzendes Scannen: das ganze Foto je Seite, ohne Zuschnitt und Filter. Die Bilder liegen in `files`. */
  originals?: { sha256: string; size: number }[];
  /** Zeitpunkt, zu dem „lesbar und vollständig“ bestätigt wurde */
  checked_at?: string;
  /** Storniert statt gelöscht: bleibt gespeichert, zählt aber nicht mehr. */
  voided_at?: string;
  void_reason?: string;
  /** Nur bei Rechnungen, die eine App erzeugt hat. */
  snapshot?: InvoiceSnapshot;
  /** Stornorechnung: Nummer der stornierten Rechnung */
  cancels?: string;
  /** Herkunft aus Teilewerk, damit nichts doppelt übernommen wird */
  import_key?: string;
  created_at: string;
  updated_at: string;
}
export interface StoredFile { id: number; data: ArrayBuffer; originals?: ArrayBuffer[] }

export interface InfoEntry { label: string; value: string }
export interface Settings {
  business_name: string; owner_name: string; street: string; zip: string; city: string; email: string; phone: string;
  tax_number: string; iban: string; bank_name: string; bic?: string; paypal?: string; lucid_number: string;
  invoice_prefix: string;
  website?: string; tax_office?: string; vat_status?: string; vat_id?: string; econ_id?: string; tax_id?: string;
  business_start?: string; trade_office?: string; trade_ref?: string;
  info_extra?: InfoEntry[];
}
export const EMPTY_SETTINGS: Settings = {
  business_name: "", owner_name: "", street: "", zip: "", city: "", email: "", phone: "",
  tax_number: "", iban: "", bank_name: "", lucid_number: "", invoice_prefix: "VS",
};

export interface AuditEntry {
  id: number; at: string; action: string; entity: string; entity_id: number | null;
  details: Record<string, unknown>; prev: string; hash: string;
}
