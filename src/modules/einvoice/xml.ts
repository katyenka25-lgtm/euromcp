import { dec, money, type InvoiceModel, type Party, type TaxCategory } from "./model.js";

export function xmlEscape(s: unknown): string {
  return String(s ?? "").replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;").replace(/"/g, "&quot;").replace(/'/g, "&apos;");
}

const EXEMPTION_REASON: Record<TaxCategory, string | null> = {
  S: null,
  AE: "Reverse charge",
  Z: null,
  E: "Exempt from VAT",
};

const d102 = (iso: string) => iso.replace(/-/g, "");

function ciiParty(tag: string, p: Party, indent: string): string {
  const i = indent;
  let s = i + "<" + tag + ">\n";
  s += i + "  <ram:Name>" + xmlEscape(p.name) + "</ram:Name>\n";
  s += i + "  <ram:PostalTradeAddress>\n";
  if (p.postalCode) s += i + "    <ram:PostcodeCode>" + xmlEscape(p.postalCode) + "</ram:PostcodeCode>\n";
  if (p.street) s += i + "    <ram:LineOne>" + xmlEscape(p.street) + "</ram:LineOne>\n";
  if (p.city) s += i + "    <ram:CityName>" + xmlEscape(p.city) + "</ram:CityName>\n";
  s += i + "    <ram:CountryID>" + xmlEscape(p.country) + "</ram:CountryID>\n";
  s += i + "  </ram:PostalTradeAddress>\n";
  if (p.email) {
    s += i + "  <ram:URIUniversalCommunication>\n" + i + "    <ram:URIID schemeID=\"EM\">" + xmlEscape(p.email) + "</ram:URIID>\n" + i + "  </ram:URIUniversalCommunication>\n";
  }
  if (p.vatId) {
    s += i + "  <ram:SpecifiedTaxRegistration>\n" + i + "    <ram:ID schemeID=\"VA\">" + xmlEscape(p.vatId) + "</ram:ID>\n" + i + "  </ram:SpecifiedTaxRegistration>\n";
  }
  s += i + "</" + tag + ">\n";
  return s;
}

export const FACTURX_PROFILE_EN16931 = "urn:cen.eu:en16931:2017";

/** ZUGFeRD 2.x / Factur-X, profile EN 16931 (Comfort), UN/CEFACT Cross Industry Invoice D16B. */
export function buildCiiXml(m: InvoiceModel): string {
  let x = '<?xml version="1.0" encoding="UTF-8"?>\n';
  x += '<rsm:CrossIndustryInvoice xmlns:rsm="urn:un:unece:uncefact:data:standard:CrossIndustryInvoice:100" xmlns:ram="urn:un:unece:uncefact:data:standard:ReusableAggregateBusinessInformationEntity:100" xmlns:qdt="urn:un:unece:uncefact:data:standard:QualifiedDataType:100" xmlns:udt="urn:un:unece:uncefact:data:standard:UnqualifiedDataType:100">\n';
  x += "  <rsm:ExchangedDocumentContext>\n    <ram:GuidelineSpecifiedDocumentContextParameter>\n      <ram:ID>" + FACTURX_PROFILE_EN16931 + "</ram:ID>\n    </ram:GuidelineSpecifiedDocumentContextParameter>\n  </rsm:ExchangedDocumentContext>\n";
  x += "  <rsm:ExchangedDocument>\n    <ram:ID>" + xmlEscape(m.invoiceNumber) + "</ram:ID>\n    <ram:TypeCode>380</ram:TypeCode>\n";
  x += '    <ram:IssueDateTime>\n      <udt:DateTimeString format="102">' + d102(m.issueDate) + "</udt:DateTimeString>\n    </ram:IssueDateTime>\n";
  if (m.note) x += "    <ram:IncludedNote>\n      <ram:Content>" + xmlEscape(m.note) + "</ram:Content>\n    </ram:IncludedNote>\n";
  if (m.reverseCharge) x += "    <ram:IncludedNote>\n      <ram:Content>Reverse charge</ram:Content>\n    </ram:IncludedNote>\n";
  x += "  </rsm:ExchangedDocument>\n";

  x += "  <rsm:SupplyChainTradeTransaction>\n";
  for (const it of m.items) {
    x += "    <ram:IncludedSupplyChainTradeLineItem>\n";
    x += "      <ram:AssociatedDocumentLineDocument>\n        <ram:LineID>" + it.lineId + "</ram:LineID>\n      </ram:AssociatedDocumentLineDocument>\n";
    x += "      <ram:SpecifiedTradeProduct>\n        <ram:Name>" + xmlEscape(it.description) + "</ram:Name>\n      </ram:SpecifiedTradeProduct>\n";
    x += "      <ram:SpecifiedLineTradeAgreement>\n        <ram:NetPriceProductTradePrice>\n          <ram:ChargeAmount>" + dec(it.unitPrice) + "</ram:ChargeAmount>\n        </ram:NetPriceProductTradePrice>\n      </ram:SpecifiedLineTradeAgreement>\n";
    x += '      <ram:SpecifiedLineTradeDelivery>\n        <ram:BilledQuantity unitCode="' + it.unitCode + '">' + dec(it.quantity) + "</ram:BilledQuantity>\n      </ram:SpecifiedLineTradeDelivery>\n";
    x += "      <ram:SpecifiedLineTradeSettlement>\n        <ram:ApplicableTradeTax>\n          <ram:TypeCode>VAT</ram:TypeCode>\n          <ram:CategoryCode>" + it.taxCategory + "</ram:CategoryCode>\n          <ram:RateApplicablePercent>" + dec(it.vatRate, 2) + "</ram:RateApplicablePercent>\n        </ram:ApplicableTradeTax>\n";
    x += "        <ram:SpecifiedTradeSettlementLineMonetarySummation>\n          <ram:LineTotalAmount>" + money(it.lineTotalCents) + "</ram:LineTotalAmount>\n        </ram:SpecifiedTradeSettlementLineMonetarySummation>\n      </ram:SpecifiedLineTradeSettlement>\n";
    x += "    </ram:IncludedSupplyChainTradeLineItem>\n";
  }

  x += "    <ram:ApplicableHeaderTradeAgreement>\n";
  if (m.buyerReference) x += "      <ram:BuyerReference>" + xmlEscape(m.buyerReference) + "</ram:BuyerReference>\n";
  x += ciiParty("ram:SellerTradeParty", m.seller, "      ");
  x += ciiParty("ram:BuyerTradeParty", m.buyer, "      ");
  x += "    </ram:ApplicableHeaderTradeAgreement>\n";

  x += "    <ram:ApplicableHeaderTradeDelivery>\n";
  if (m.deliveryDate) x += '      <ram:ActualDeliverySupplyChainEvent>\n        <ram:OccurrenceDateTime>\n          <udt:DateTimeString format="102">' + d102(m.deliveryDate) + "</udt:DateTimeString>\n        </ram:OccurrenceDateTime>\n      </ram:ActualDeliverySupplyChainEvent>\n";
  x += "    </ram:ApplicableHeaderTradeDelivery>\n";

  x += "    <ram:ApplicableHeaderTradeSettlement>\n";
  if (m.payment.reference) x += "      <ram:PaymentReference>" + xmlEscape(m.payment.reference) + "</ram:PaymentReference>\n";
  x += "      <ram:InvoiceCurrencyCode>" + xmlEscape(m.currency) + "</ram:InvoiceCurrencyCode>\n";
  if (m.payment.iban) {
    x += "      <ram:SpecifiedTradeSettlementPaymentMeans>\n        <ram:TypeCode>58</ram:TypeCode>\n        <ram:PayeePartyCreditorFinancialAccount>\n          <ram:IBANID>" + xmlEscape(m.payment.iban) + "</ram:IBANID>\n";
    if (m.payment.accountHolder) x += "          <ram:AccountName>" + xmlEscape(m.payment.accountHolder) + "</ram:AccountName>\n";
    x += "        </ram:PayeePartyCreditorFinancialAccount>\n";
    if (m.payment.bic) x += "        <ram:PayeeSpecifiedCreditorFinancialInstitution>\n          <ram:BICID>" + xmlEscape(m.payment.bic) + "</ram:BICID>\n        </ram:PayeeSpecifiedCreditorFinancialInstitution>\n";
    x += "      </ram:SpecifiedTradeSettlementPaymentMeans>\n";
  }
  for (const t of m.taxes) {
    x += "      <ram:ApplicableTradeTax>\n";
    x += "        <ram:CalculatedAmount>" + money(t.taxCents) + "</ram:CalculatedAmount>\n        <ram:TypeCode>VAT</ram:TypeCode>\n";
    const reason = EXEMPTION_REASON[t.category];
    if (reason) x += "        <ram:ExemptionReason>" + reason + "</ram:ExemptionReason>\n";
    x += "        <ram:BasisAmount>" + money(t.basisCents) + "</ram:BasisAmount>\n        <ram:CategoryCode>" + t.category + "</ram:CategoryCode>\n";
    x += "        <ram:RateApplicablePercent>" + dec(t.rate, 2) + "</ram:RateApplicablePercent>\n";
    x += "      </ram:ApplicableTradeTax>\n";
  }
  if (m.dueDate) {
    x += '      <ram:SpecifiedTradePaymentTerms>\n        <ram:DueDateDateTime>\n          <udt:DateTimeString format="102">' + d102(m.dueDate) + "</udt:DateTimeString>\n        </ram:DueDateDateTime>\n      </ram:SpecifiedTradePaymentTerms>\n";
  }
  x += "      <ram:SpecifiedTradeSettlementHeaderMonetarySummation>\n";
  x += "        <ram:LineTotalAmount>" + money(m.netCents) + "</ram:LineTotalAmount>\n";
  x += "        <ram:TaxBasisTotalAmount>" + money(m.netCents) + "</ram:TaxBasisTotalAmount>\n";
  x += '        <ram:TaxTotalAmount currencyID="' + xmlEscape(m.currency) + '">' + money(m.taxCents) + "</ram:TaxTotalAmount>\n";
  x += "        <ram:GrandTotalAmount>" + money(m.grossCents) + "</ram:GrandTotalAmount>\n";
  x += "        <ram:DuePayableAmount>" + money(m.grossCents) + "</ram:DuePayableAmount>\n";
  x += "      </ram:SpecifiedTradeSettlementHeaderMonetarySummation>\n";
  x += "    </ram:ApplicableHeaderTradeSettlement>\n";
  x += "  </rsm:SupplyChainTradeTransaction>\n</rsm:CrossIndustryInvoice>\n";
  return x;
}

function ebiParty(tag: string, p: Party): string {
  let s = "\t<" + tag + ">\n";
  if (p.vatId) s += "\t\t<eb:VATIdentificationNumber>" + xmlEscape(p.vatId) + "</eb:VATIdentificationNumber>\n";
  s += "\t\t<eb:Address>\n\t\t\t<eb:Name>" + xmlEscape(p.name) + "</eb:Name>\n";
  s += "\t\t\t<eb:Street>" + xmlEscape(p.street ?? "") + "</eb:Street>\n";
  s += "\t\t\t<eb:Town>" + xmlEscape(p.city ?? "") + "</eb:Town>\n";
  s += "\t\t\t<eb:ZIP>" + xmlEscape(p.postalCode ?? "") + "</eb:ZIP>\n";
  s += '\t\t\t<eb:Country eb:CountryCode="' + xmlEscape(p.country) + '">' + xmlEscape(p.country) + "</eb:Country>\n";
  if (p.email) s += "\t\t\t<eb:Email>" + xmlEscape(p.email) + "</eb:Email>\n";
  s += "\t\t</eb:Address>\n\t</" + tag + ">\n";
  return s;
}

/** Austrian ebInterface 6.1 */
export function buildEbInterfaceXml(m: InvoiceModel): string {
  let x = '<?xml version="1.0" encoding="UTF-8"?>\n';
  x += '<eb:Invoice xmlns:eb="http://www.ebinterface.at/schema/6p1/" eb:GeneratingSystem="EuroMCP" eb:DocumentType="Invoice" eb:InvoiceCurrency="' + xmlEscape(m.currency) + '" eb:Language="' + m.locale + '">\n';
  x += "\t<eb:InvoiceNumber>" + xmlEscape(m.invoiceNumber) + "</eb:InvoiceNumber>\n";
  x += "\t<eb:InvoiceDate>" + m.issueDate + "</eb:InvoiceDate>\n";
  x += ebiParty("eb:Biller", m.seller);
  x += ebiParty("eb:InvoiceRecipient", m.buyer);
  x += "\t<eb:Details>\n\t\t<eb:ItemList>\n";
  for (const it of m.items) {
    x += "\t\t\t<eb:ListLineItem>\n";
    x += "\t\t\t\t<eb:PositionNumber>" + it.lineId + "</eb:PositionNumber>\n";
    x += "\t\t\t\t<eb:Description>" + xmlEscape(it.description) + "</eb:Description>\n";
    x += '\t\t\t\t<eb:Quantity eb:Unit="' + xmlEscape(it.unit || "C62") + '">' + dec(it.quantity) + "</eb:Quantity>\n";
    x += "\t\t\t\t<eb:UnitPrice>" + dec(it.unitPrice) + "</eb:UnitPrice>\n";
    x += '\t\t\t\t<eb:TaxItem>\n\t\t\t\t\t<eb:TaxableAmount>' + money(it.lineTotalCents) + "</eb:TaxableAmount>\n";
    x += '\t\t\t\t\t<eb:TaxPercent eb:TaxCategoryCode="' + it.taxCategory + '">' + dec(it.vatRate, 2) + "</eb:TaxPercent>\n\t\t\t\t</eb:TaxItem>\n";
    x += "\t\t\t\t<eb:LineItemAmount>" + money(it.lineTotalCents) + "</eb:LineItemAmount>\n";
    x += "\t\t\t</eb:ListLineItem>\n";
  }
  x += "\t\t</eb:ItemList>\n\t</eb:Details>\n";
  x += "\t<eb:Tax>\n";
  for (const t of m.taxes) {
    x += '\t\t<eb:VAT>\n\t\t\t<eb:Item>\n\t\t\t\t<eb:TaxableAmount>' + money(t.basisCents) + "</eb:TaxableAmount>\n";
    x += '\t\t\t\t<eb:TaxPercent eb:TaxCategoryCode="' + t.category + '">' + dec(t.rate, 2) + "</eb:TaxPercent>\n";
    x += "\t\t\t\t<eb:Amount>" + money(t.taxCents) + "</eb:Amount>\n\t\t\t</eb:Item>\n\t\t</eb:VAT>\n";
  }
  x += "\t</eb:Tax>\n";
  if (m.reverseCharge) x += "\t<eb:TaxExemption>Reverse charge</eb:TaxExemption>\n";
  x += "\t<eb:TotalGrossAmount>" + money(m.grossCents) + "</eb:TotalGrossAmount>\n";
  if (m.payment.reference) x += "\t<eb:PaymentReference>" + xmlEscape(m.payment.reference) + "</eb:PaymentReference>\n";
  if (m.payment.iban) {
    x += '\t<eb:PaymentMethod>\n\t\t<eb:UniversalBankTransaction>\n\t\t\t<eb:BeneficiaryAccount>\n';
    if (m.payment.accountHolder) x += "\t\t\t\t<eb:BankAccountOwner>" + xmlEscape(m.payment.accountHolder) + "</eb:BankAccountOwner>\n";
    x += "\t\t\t\t<eb:IBAN>" + xmlEscape(m.payment.iban) + "</eb:IBAN>\n";
    if (m.payment.bic) x += "\t\t\t\t<eb:BIC>" + xmlEscape(m.payment.bic) + "</eb:BIC>\n";
    x += "\t\t\t</eb:BeneficiaryAccount>\n\t\t</eb:UniversalBankTransaction>\n\t</eb:PaymentMethod>\n";
  }
  if (m.dueDate) x += "\t<eb:PaymentConditions>\n\t\t<eb:DueDate>" + m.dueDate + "</eb:DueDate>\n\t</eb:PaymentConditions>\n";
  if (m.note) x += "\t<eb:Comment>" + xmlEscape(m.note) + "</eb:Comment>\n";
  x += "</eb:Invoice>\n";
  return x;
}
