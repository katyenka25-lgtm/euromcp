import type { Locale } from "../core/locales.js";
import { REST_I18N } from "./i18nRest.js";

type TitleMap = Record<string, string>;

const EN: TitleMap = {
  "vat-iban": "EU VAT and IBAN validation",
  "e-invoices": "EU/DACH e-invoices",
  pdf: "PDF quotes, certificates and documents",
  approvals: "Human-in-the-Loop approvals",
  deadlines: "Business days, holidays and notice periods",
  "sepa-qr": "EPC / SEPA payment QR codes",
  "ecb-vat": "ECB exchange rates and EU VAT calculator",
  gdpr: "GDPR / PII anonymizer",
  email: "Email and domain validator",
  webpage: "AI-friendly webpage cleaner",
  "invoice-extract": "Invoice and document to JSON",
  validate_iban: "Validate IBAN",
  validate_vat: "Validate EU VAT number",
  list_holidays: "List public holidays",
  is_business_day: "Check business day",
  add_business_days: "Add business days",
  business_days_between: "Count business days",
  calculate_notice_period: "Calculate notice period",
  generate_pdf: "Generate PDF",
  get_usage: "Get API usage",
  create_approval: "Create approval request",
  get_approval: "Get approval status",
  list_approvals: "List approvals",
  cancel_approval: "Cancel approval",
  generate_einvoice: "Generate e-invoice",
  parse_einvoice: "Parse e-invoice",
  generate_sepa_qr: "Generate SEPA payment QR",
  get_ecb_exchange_rates: "Get ECB exchange rates",
  calculate_eu_vat: "Calculate EU VAT",
  anonymize_pii: "Anonymize personal data",
  validate_email: "Validate email or domain",
  clean_webpage: "Clean a webpage",
  extract_invoice: "Extract invoice fields",
};

const DE: TitleMap = {
  ...EN,
  "vat-iban": "EU-UID- und IBAN-Prüfung", "e-invoices": "EU/DACH-E-Rechnungen", pdf: "PDF-Angebote, Zertifikate und Dokumente",
  approvals: "Human-in-the-Loop-Freigaben", deadlines: "Arbeitstage, Feiertage und Kündigungsfristen", "sepa-qr": "EPC-/SEPA-Zahlungs-QR-Codes",
  "ecb-vat": "EZB-Wechselkurse und EU-USt-Rechner", gdpr: "DSGVO-/PII-Anonymisierer", email: "E-Mail- und Domain-Prüfung",
  webpage: "KI-freundliche Webseitenbereinigung", "invoice-extract": "Rechnung und Dokument als JSON",
  validate_iban: "IBAN prüfen", validate_vat: "EU-UID prüfen", list_holidays: "Feiertage auflisten", is_business_day: "Arbeitstag prüfen",
  add_business_days: "Arbeitstage addieren", business_days_between: "Arbeitstage zählen", calculate_notice_period: "Kündigungsfrist berechnen",
  generate_pdf: "PDF erzeugen", get_usage: "API-Nutzung abrufen", create_approval: "Freigabeanfrage erstellen", get_approval: "Freigabestatus abrufen",
  list_approvals: "Freigaben auflisten", cancel_approval: "Freigabe abbrechen", generate_einvoice: "E-Rechnung erzeugen", parse_einvoice: "E-Rechnung einlesen",
  generate_sepa_qr: "SEPA-Zahlungs-QR erzeugen", get_ecb_exchange_rates: "EZB-Wechselkurse abrufen", calculate_eu_vat: "EU-USt berechnen",
  anonymize_pii: "Personenbezogene Daten anonymisieren", validate_email: "E-Mail oder Domain prüfen", clean_webpage: "Webseite bereinigen", extract_invoice: "Rechnungsfelder extrahieren",
};

const HU: TitleMap = {
  ...EN,
  "vat-iban": "EU adószám- és IBAN-ellenőrzés", "e-invoices": "EU/DACH e-számlák", pdf: "PDF-árajánlatok, oklevelek és dokumentumok",
  approvals: "Human-in-the-Loop jóváhagyások", deadlines: "Munkanapok, ünnepnapok és felmondási idők", "sepa-qr": "EPC / SEPA fizetési QR-kódok",
  "ecb-vat": "EKB-árfolyamok és EU ÁFA-kalkulátor", gdpr: "GDPR / személyesadat-anonimizáló", email: "E-mail- és domainellenőrző",
  webpage: "AI-barát weboldaltisztító", "invoice-extract": "Számla és dokumentum JSON-ná",
  validate_iban: "IBAN ellenőrzése", validate_vat: "EU adószám ellenőrzése", list_holidays: "Ünnepnapok listázása", is_business_day: "Munkanap ellenőrzése",
  add_business_days: "Munkanapok hozzáadása", business_days_between: "Munkanapok számlálása", calculate_notice_period: "Felmondási idő számítása",
  generate_pdf: "PDF készítése", get_usage: "API-használat lekérése", create_approval: "Jóváhagyási kérelem létrehozása", get_approval: "Jóváhagyás állapotának lekérése",
  list_approvals: "Jóváhagyások listázása", cancel_approval: "Jóváhagyás visszavonása", generate_einvoice: "E-számla készítése", parse_einvoice: "E-számla kiolvasása",
  generate_sepa_qr: "SEPA fizetési QR készítése", get_ecb_exchange_rates: "EKB-árfolyamok lekérése", calculate_eu_vat: "EU ÁFA számítása",
  anonymize_pii: "Személyes adatok anonimizálása", validate_email: "E-mail vagy domain ellenőrzése", clean_webpage: "Weboldal tisztítása", extract_invoice: "Számlaadatok kinyerése",
};

const FR: TitleMap = {
  ...EN,
  "vat-iban": "Validation TVA UE et IBAN", "e-invoices": "Factures électroniques UE/DACH", pdf: "Devis, certificats et documents PDF",
  approvals: "Validations Human-in-the-Loop", deadlines: "Jours ouvrés, jours fériés et préavis", "sepa-qr": "QR codes de paiement EPC / SEPA",
  "ecb-vat": "Taux BCE et calculateur de TVA UE", gdpr: "Anonymiseur RGPD / données personnelles", email: "Validateur d'e-mail et de domaine",
  webpage: "Nettoyage de page web pour l'IA", "invoice-extract": "Facture et document vers JSON",
  validate_iban: "Valider un IBAN", validate_vat: "Valider un numéro de TVA UE", list_holidays: "Lister les jours fériés", is_business_day: "Vérifier un jour ouvré",
  add_business_days: "Ajouter des jours ouvrés", business_days_between: "Compter les jours ouvrés", calculate_notice_period: "Calculer un préavis",
  generate_pdf: "Générer un PDF", get_usage: "Consulter l'usage API", create_approval: "Créer une demande de validation", get_approval: "Lire le statut de validation",
  list_approvals: "Lister les validations", cancel_approval: "Annuler une validation", generate_einvoice: "Générer une facture électronique", parse_einvoice: "Lire une facture électronique",
  generate_sepa_qr: "Générer un QR SEPA", get_ecb_exchange_rates: "Obtenir les taux BCE", calculate_eu_vat: "Calculer la TVA UE",
  anonymize_pii: "Anonymiser des données personnelles", validate_email: "Valider un e-mail ou un domaine", clean_webpage: "Nettoyer une page web", extract_invoice: "Extraire les champs d'une facture",
};

const IT: TitleMap = {
  ...EN,
  "vat-iban": "Convalida P. IVA UE e IBAN", "e-invoices": "Fatture elettroniche UE/DACH", pdf: "Preventivi, certificati e documenti PDF",
  approvals: "Approvazioni Human-in-the-Loop", deadlines: "Giorni lavorativi, festività e preavvisi", "sepa-qr": "Codici QR di pagamento EPC / SEPA",
  "ecb-vat": "Tassi BCE e calcolatore IVA UE", gdpr: "Anonimizzatore GDPR / dati personali", email: "Validatore email e dominio",
  webpage: "Pulizia pagine web per l'IA", "invoice-extract": "Fattura e documento in JSON",
  validate_iban: "Convalida IBAN", validate_vat: "Convalida partita IVA UE", list_holidays: "Elenca le festività", is_business_day: "Verifica giorno lavorativo",
  add_business_days: "Aggiungi giorni lavorativi", business_days_between: "Conta i giorni lavorativi", calculate_notice_period: "Calcola il preavviso",
  generate_pdf: "Genera PDF", get_usage: "Leggi utilizzo API", create_approval: "Crea richiesta di approvazione", get_approval: "Leggi stato approvazione",
  list_approvals: "Elenca approvazioni", cancel_approval: "Annulla approvazione", generate_einvoice: "Genera fattura elettronica", parse_einvoice: "Leggi fattura elettronica",
  generate_sepa_qr: "Genera QR SEPA", get_ecb_exchange_rates: "Ottieni tassi BCE", calculate_eu_vat: "Calcola IVA UE",
  anonymize_pii: "Anonimizza dati personali", validate_email: "Convalida email o dominio", clean_webpage: "Pulisci una pagina web", extract_invoice: "Estrai i campi della fattura",
};

const ES: TitleMap = {
  ...EN,
  "vat-iban": "Validación de IVA UE e IBAN", "e-invoices": "Facturas electrónicas UE/DACH", pdf: "Presupuestos, certificados y documentos PDF",
  approvals: "Aprobaciones Human-in-the-Loop", deadlines: "Días hábiles, festivos y preavisos", "sepa-qr": "Códigos QR de pago EPC / SEPA",
  "ecb-vat": "Tipos BCE y calculadora de IVA UE", gdpr: "Anonimizador RGPD / datos personales", email: "Validador de correo y dominio",
  webpage: "Limpieza de páginas web para IA", "invoice-extract": "Factura y documento a JSON",
  validate_iban: "Validar IBAN", validate_vat: "Validar número de IVA UE", list_holidays: "Listar festivos", is_business_day: "Comprobar día hábil",
  add_business_days: "Sumar días hábiles", business_days_between: "Contar días hábiles", calculate_notice_period: "Calcular preaviso",
  generate_pdf: "Generar PDF", get_usage: "Consultar uso de la API", create_approval: "Crear solicitud de aprobación", get_approval: "Consultar estado de aprobación",
  list_approvals: "Listar aprobaciones", cancel_approval: "Cancelar aprobación", generate_einvoice: "Generar factura electrónica", parse_einvoice: "Leer factura electrónica",
  generate_sepa_qr: "Generar QR SEPA", get_ecb_exchange_rates: "Obtener tipos BCE", calculate_eu_vat: "Calcular IVA UE",
  anonymize_pii: "Anonimizar datos personales", validate_email: "Validar correo o dominio", clean_webpage: "Limpiar una página web", extract_invoice: "Extraer campos de factura",
};

const RO: TitleMap = {
  ...EN,
  "vat-iban": "Validare TVA UE și IBAN", "e-invoices": "Facturi electronice UE/DACH", pdf: "Oferte, certificate și documente PDF",
  approvals: "Aprobări Human-in-the-Loop", deadlines: "Zile lucrătoare, sărbători și preavize", "sepa-qr": "Coduri QR de plată EPC / SEPA",
  "ecb-vat": "Cursuri BCE și calculator TVA UE", gdpr: "Anonimizator GDPR / date personale", email: "Validator de e-mail și domeniu",
  webpage: "Curățare pagini web pentru IA", "invoice-extract": "Factură și document în JSON",
  validate_iban: "Validare IBAN", validate_vat: "Validare cod TVA UE", list_holidays: "Listare sărbători", is_business_day: "Verificare zi lucrătoare",
  add_business_days: "Adăugare zile lucrătoare", business_days_between: "Numărare zile lucrătoare", calculate_notice_period: "Calcul preaviz",
  generate_pdf: "Generare PDF", get_usage: "Citire utilizare API", create_approval: "Creare cerere de aprobare", get_approval: "Citire stare aprobare",
  list_approvals: "Listare aprobări", cancel_approval: "Anulare aprobare", generate_einvoice: "Generare factură electronică", parse_einvoice: "Citire factură electronică",
  generate_sepa_qr: "Generare QR SEPA", get_ecb_exchange_rates: "Preluare cursuri BCE", calculate_eu_vat: "Calcul TVA UE",
  anonymize_pii: "Anonimizare date personale", validate_email: "Validare e-mail sau domeniu", clean_webpage: "Curățare pagină web", extract_invoice: "Extragere câmpuri factură",
};

const BY_LOCALE: Partial<Record<Locale, TitleMap>> = { en: EN, de: DE, hu: HU, fr: FR, it: IT, es: ES, ro: RO };
for (const [locale, pack] of Object.entries(REST_I18N)) BY_LOCALE[locale as Locale] = { ...EN, ...pack!.titles };

export function pageTitle(locale: Locale, key: string): string {
  return BY_LOCALE[locale]?.[key] ?? EN[key] ?? key;
}
