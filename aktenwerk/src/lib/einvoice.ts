// E-Rechnungen als XML lesen: XRechnung/EN 16931 in beiden Schreibweisen (UBL und CII). Nur zum Anzeigen und Vorausfüllen,
// abgelegt wird immer die unveränderte Originaldatei. ZUGFeRD-PDFs werden wie jedes PDF im Original gespeichert.

export interface EInvoice {
  format: string; credit: boolean; number: string; date: string; due: string; seller: string; buyer: string; currency: string; iban: string; note: string;
  net: string; tax: string; total: string; payable: string; lines: { name: string; quantity: string; total: string }[];
}

export function decodeXml(data: ArrayBuffer): string {
  const b = new Uint8Array(data);
  const head = new TextDecoder("latin1").decode(b.slice(0, 200));
  const enc = b[0] === 0xff && b[1] === 0xfe ? "utf-16le" : b[0] === 0xfe && b[1] === 0xff ? "utf-16be" : /encoding=["']([\w-]+)["']/i.exec(head)?.[1] ?? "utf-8";
  try { return new TextDecoder(enc).decode(b); } catch { return new TextDecoder().decode(b); }
}

const kids = (e: Element | null, name: string) => (e ? [...e.children].filter((c) => c.localName === name) : []);
/** Folgt einem Pfad aus Elementnamen, unabhängig von den Namensraum-Kürzeln. */
const at = (e: Element | null, path: string): Element | null => path.split("/").reduce<Element | null>((x, n) => kids(x, n)[0] ?? null, e);
const text = (e: Element | null, ...paths: string[]) => { for (const p of paths) { const t = at(e, p)?.textContent?.trim(); if (t) return t; } return ""; };
const day = (s: string) => (/^\d{8}/.test(s) ? `${s.slice(0, 4)}-${s.slice(4, 6)}-${s.slice(6, 8)}` : s.slice(0, 10));

/** Null, wenn die Datei keine lesbare E-Rechnung ist. */
export function parseEInvoice(data: ArrayBuffer): EInvoice | null {
  const doc = new DOMParser().parseFromString(decodeXml(data).replace(/^\uFEFF/, ""), "application/xml");
  const r = doc.documentElement;
  if (!r || doc.getElementsByTagName("parsererror").length) return null;
  if (r.localName === "Invoice" || r.localName === "CreditNote") {
    const credit = r.localName === "CreditNote" || text(r, "InvoiceTypeCode") === "381";
    const party = (p: string) => text(r, `${p}/Party/PartyLegalEntity/RegistrationName`, `${p}/Party/PartyName/Name`);
    const inv: EInvoice = {
      format: "XRechnung (UBL)", credit, number: text(r, "ID"), date: day(text(r, "IssueDate")), due: day(text(r, "DueDate", "PaymentMeans/PaymentDueDate")),
      seller: party("AccountingSupplierParty"), buyer: party("AccountingCustomerParty"), currency: text(r, "DocumentCurrencyCode"), iban: text(r, "PaymentMeans/PayeeFinancialAccount/ID"), note: text(r, "Note"),
      net: text(r, "LegalMonetaryTotal/TaxExclusiveAmount"), tax: text(r, "TaxTotal/TaxAmount"), total: text(r, "LegalMonetaryTotal/TaxInclusiveAmount"), payable: text(r, "LegalMonetaryTotal/PayableAmount"),
      lines: [...kids(r, "InvoiceLine"), ...kids(r, "CreditNoteLine")].map((l) => ({ name: text(l, "Item/Name", "Item/Description"), quantity: text(l, "InvoicedQuantity", "CreditedQuantity"), total: text(l, "LineExtensionAmount") })),
    };
    return inv.number ? inv : null;
  }
  if (r.localName === "CrossIndustryInvoice") {
    const t = at(r, "SupplyChainTradeTransaction"), agreement = at(t, "ApplicableHeaderTradeAgreement"), pay = at(t, "ApplicableHeaderTradeSettlement");
    const sums = at(pay, "SpecifiedTradeSettlementHeaderMonetarySummation");
    const inv: EInvoice = {
      format: "XRechnung/ZUGFeRD (CII)", credit: text(r, "ExchangedDocument/TypeCode") === "381", number: text(r, "ExchangedDocument/ID"), date: day(text(r, "ExchangedDocument/IssueDateTime/DateTimeString")),
      due: day(text(pay, "SpecifiedTradePaymentTerms/DueDateDateTime/DateTimeString")), seller: text(agreement, "SellerTradeParty/Name"), buyer: text(agreement, "BuyerTradeParty/Name"),
      currency: text(pay, "InvoiceCurrencyCode"), iban: text(pay, "SpecifiedTradeSettlementPaymentMeans/PayeePartyCreditorFinancialAccount/IBANID"), note: text(r, "ExchangedDocument/IncludedNote/Content"),
      net: text(sums, "TaxBasisTotalAmount"), tax: text(sums, "TaxTotalAmount"), total: text(sums, "GrandTotalAmount"), payable: text(sums, "DuePayableAmount"),
      lines: kids(t, "IncludedSupplyChainTradeLineItem").map((l) => ({
        name: text(l, "SpecifiedTradeProduct/Name"), quantity: text(l, "SpecifiedLineTradeDelivery/BilledQuantity"),
        total: text(l, "SpecifiedLineTradeSettlement/SpecifiedTradeSettlementLineMonetarySummation/LineTotalAmount"),
      })),
    };
    return inv.number ? inv : null;
  }
  return null;
}

/** „1234.5“ → „1234,50“ für Felder und Anzeige. */
export const amountDe = (s: string) => (s && Number.isFinite(Number(s)) ? Number(s).toFixed(2).replace(".", ",") : "");
