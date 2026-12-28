// Klient REST do backendu .NET (Frank.Api).
// W dev Vite proxy przekazuje /api -> http://localhost:5203,
// w Dockerze ten sam origin serwuje API + statyczny frontend.

import type { CostInvoice, SalesInvoice, TaxpayerSettings } from '../../src-shared/tax/types.js';
import { PKD, RYCZALT, type PkdEntry, type RyczaltEntry } from '../../src-shared/dictionaries.js';
import { DEFAULT_SETTINGS, stawkiNaRok, type Rates2026 } from '../../src-shared/tax/rates2026.js';
import { ApiError, bladApi, body, req } from './http.js';
import { poZapisie } from './kolejka.js';

export { ApiError, bladApi };

/** Backend trzyma PKD jako JSON-string (pkdJson); frontend operuje na tablicy. */
export function mapSettingsIn(raw: Record<string, unknown>): TaxpayerSettings {
  let pkd: string[] | undefined;
  try {
    const v = JSON.parse(String(raw['pkdJson'] ?? '[]'));
    if (Array.isArray(v)) pkd = v.filter((x): x is string => typeof x === 'string');
  } catch {
    /* ignore */
  }
  const { pkdJson: _ignored, ...rest } = raw;
  void _ignored;
  const s = { ...(rest as object), pkd } as TaxpayerSettings & Record<string, unknown>;
  // Normalizacja legacy schematów ZUS (ulgowy→start, maly→maly_plus)
  if (s.zusSchemat === 'ulgowy') s.zusSchemat = 'start';
  if (s.zusSchemat === 'maly') s.zusSchemat = 'maly_plus';
  // FIX NaN: backend serializuje `ZusFpMies` jako `zusFpMies`, frontend oczekuje `zusFPMies`.
  // Akceptuj obie pisownie (starsze localStorage / API), kanonicznie `zusFPMies`.
  const fpLegacy = (s as Record<string, unknown>)['zusFpMies'];
  if ((s.zusFPMies === undefined || s.zusFPMies === null) && typeof fpLegacy === 'number') {
    s.zusFPMies = fpLegacy as number;
  }
  if (typeof s.zusFPMies !== 'number' || !Number.isFinite(s.zusFPMies)) {
    s.zusFPMies = DEFAULT_SETTINGS.zusFPMies;
  }
  if (typeof s.zusSpoleczneMies !== 'number' || !Number.isFinite(s.zusSpoleczneMies)) {
    s.zusSpoleczneMies = DEFAULT_SETTINGS.zusSpoleczneMies;
  }
  if (typeof s.zusZdrowotnaMies !== 'number' || !Number.isFinite(s.zusZdrowotnaMies)) {
    s.zusZdrowotnaMies = DEFAULT_SETTINGS.zusZdrowotnaMies;
  }
  return s as TaxpayerSettings;
}

export function mapSettingsOut(patch: Partial<TaxpayerSettings>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [k, v] of Object.entries(patch)) {
    if (k === 'pkd') out['pkdJson'] = JSON.stringify(v ?? []);
    else if (k === 'zusFPMies') out['zusFpMies'] = v ?? null;
    else out[k] = v === undefined ? null : v;
  }
  return out;
}

export const api = {
  sales: (): Promise<SalesInvoice[]> => req('/sales'),
  costs: (): Promise<CostInvoice[]> => req('/costs'),
  settings: (): Promise<TaxpayerSettings> =>
    req<Record<string, unknown>>('/settings').then(mapSettingsIn),
  contractors: (): Promise<ContractorFull[]> => req('/kontrahenci'),
  /** Podmiot z rejestrów po NIP (Biała Lista VAT + KRS). Rzuca ApiError (400/404/504). */
  registryLookup: (nip: string): Promise<RegistrySubject> =>
    req(`/rejestry/podmiot?nip=${encodeURIComponent(nip)}`, undefined, 15000),

  /** Kontrahent UE w VIES (do WDT/WNT/eksportu 0%). Rzuca ApiError (400/404/504). */
  viesLookup: (kraj: string, nip: string): Promise<ViesWynik> =>
    req(`/rejestry/vies?kraj=${encodeURIComponent(kraj)}&nip=${encodeURIComponent(nip)}`, undefined, 15000),

  /** Podmiot z GUS REGON (wymaga klucza BIR w Ustawieniach). Rzuca ApiError (400/404/504). */
  gusLookup: (nip: string): Promise<GusWynik> =>
    req(`/rejestry/gus?nip=${encodeURIComponent(nip)}`, undefined, 15000),

  pkd: (): Promise<PkdEntry[]> => req<PkdEntry[]>('/slowniki/pkd').catch(() => PKD),
  /** Urzędy skarbowe ze słownika MF (kod + nazwa) — wyszukiwarka po mieście/nazwie. */
  urzedy: (q = ''): Promise<UrzadSk[]> =>
    req<UrzadSk[]>(`/slowniki/urzedy?q=${encodeURIComponent(q)}`).catch(() => []),
  ryczaltRates: (): Promise<RyczaltEntry[]> => req<RyczaltEntry[]>('/slowniki/ryczalt').catch(() => RYCZALT),
  /** Stawki roczne ZUS/limitów z API (fallback: wbudowana tabela). */
  stawki: (rok: number): Promise<Rates2026> =>
    req<Record<string, number> & Partial<Pick<Rates2026, 'ryczaltZdrowotnaTiers' | 'nieogloszone'>>>(`/slowniki/stawki?rok=${rok}`)
      .then((s) => {
        const base = stawkiNaRok(rok);
        return {
          ...base,
          zusDuzySpoleczne: s['zusDuzySpoleczne'] ?? base.zusDuzySpoleczne,
          // backend serializuje `ZusDuzyFp` jako `zusDuzyFp`, frontend historycznie `zusDuzyFP` — akceptuj obie.
          zusDuzyFP: s['zusDuzyFP'] ?? s['zusDuzyFp'] ?? base.zusDuzyFP,
          zusZdrowotnaMinLiniowy: s['zusZdrowotnaMin'] ?? base.zusZdrowotnaMinLiniowy,
          zusZdrowotnaMinRyczalt: s['zusZdrowotnaMin'] ?? base.zusZdrowotnaMinRyczalt,
          zusZdrowotnaMinStyczen: s['zusZdrowotnaMinStyczen'] ?? base.zusZdrowotnaMinStyczen,
          ryczaltZdrowotnaTiers: s.ryczaltZdrowotnaTiers ?? base.ryczaltZdrowotnaTiers,
          placaMinimalna: s['placaMinimalna'] ?? base.placaMinimalna,
          przecietnePrognozowane: s['przecietnePrognozowane'] ?? base.przecietnePrognozowane,
          nieogloszone: s.nieogloszone ?? base.nieogloszone,
          liniowyZdrowotnaLimitRoczny: s['liniowyZdrowotnaLimit'] ?? base.liniowyZdrowotnaLimitRoczny,
          vatLimitZwolnienia: s['vatLimitZwolnienia'] ?? base.vatLimitZwolnienia,
        };
      })
      .catch(() => stawkiNaRok(rok)),

  ksef: {
    status: (): Promise<KsefStatus> => req('/ksef/status'),
    zapiszCertyfikat: (c: { certyfikat: string; klucz: string | null; haslo: string }): Promise<KsefStatus> =>
      req('/ksef/certyfikat', { method: 'PUT', ...body(c) }, 15000),
    usunCertyfikat: (): Promise<KsefStatus> => req('/ksef/certyfikat', { method: 'DELETE' }),
    sprawdz: (): Promise<{ ok: boolean; srodowisko: string; info: string }> =>
      poZapisie(() => req('/ksef/sprawdz', { method: 'POST', ...body({}) }, 90000)),
    /** Wysyłka faktury jako FA(3) do KSeF (budowa XML + szyfrowanie po stronie backendu). */
    wyslij: (idFaktury: string): Promise<KsefWysylka> =>
      poZapisie(() => req('/ksef/wyslij', { method: 'POST', ...body({ idFaktury }) }, 120000)),
    /** Odbiór metadanych faktur zakupowych (jestem nabywcą). */
    odbior: (od?: string, doDnia?: string): Promise<KsefOdbiorWynik> =>
      poZapisie(() => req('/ksef/odbior', { method: 'POST', ...body({ od, do: doDnia }) }, 120000)),
    /** Podgląd FA(3) XML bez wysyłki (weryfikacja przed wysyłką). */
    podglad: (idFaktury: string): Promise<{ xml: string; formCode: string; schemaVersion: string; walidacja: { ok: boolean; bledy: string[]; pominieta: boolean } }> =>
      poZapisie(() => req(`/ksef/podglad?idFaktury=${encodeURIComponent(idFaktury)}`, undefined, 30000)),
  },

  jpk: {
    /** Podgląd JPK_V7M(3)/V7K(3) z danych w bazie + walidacja XSD MF. */
    podglad: (miesiac: string, kwartalnie: boolean, nadwyzka: number): Promise<JpkPodglad> =>
      poZapisie(() => req(`/jpk/podglad?miesiac=${encodeURIComponent(miesiac)}&kwartalnie=${kwartalnie}&nadwyzka=${nadwyzka}`, undefined, 30000)),
    /** Wysyłka JPK danymi autoryzującymi (NIP/PESEL + imię + nazwisko + data ur. + przychód sprzed 2 lat). */
    wyslij: (r: JpkWyslijReq): Promise<JpkWyslijWynik> =>
      poZapisie(() => req('/jpk/wyslij', { method: 'POST', ...body(r) }, 400000)),
  },

  wysylki: {
    lista: (): Promise<Wysylka[]> => req('/wysylki'),
    oznacz: (lista: WysylkaReczna[]): Promise<{ zapisano: number; pominieto: number }> =>
      req('/wysylki/reczne', { method: 'POST', ...body(lista) }),
    odswiez: (id: string): Promise<Wysylka> =>
      req(`/wysylki/${id}/odswiez`, { method: 'POST' }, 90000),
    usun: (id: string): Promise<void> => req(`/wysylki/${id}`, { method: 'DELETE' }),
    plik: (id: string, plik: 'upo' | 'xml'): string => `/api/wysylki/${id}/${plik}`,
  },

  backup: {
    lista: (): Promise<{ katalog: string; pliki: BackupPlik[] }> => req('/backup'),
    utworz: (): Promise<BackupPlik> => poZapisie(() => req('/backup', { method: 'POST' }, 60000)),
    adres: (nazwa: string): string => `/api/backup/${encodeURIComponent(nazwa)}`,
    przywroc: (nazwa: string): Promise<BackupLiczby> =>
      poZapisie(() => req(`/backup/${encodeURIComponent(nazwa)}/przywroc`, { method: 'POST' }, 120000)),
    sprawdz: (tresc: string): Promise<BackupLiczby> => req('/backup/sprawdz', { method: 'POST', body: tresc }, 120000),
    importuj: (tresc: string): Promise<BackupLiczby> =>
      poZapisie(() => req('/backup/import', { method: 'POST', body: tresc }, 120000)),
  },

  zus: {
    /** Propozycja wartości DRA z wyliczeń aplikacji (podział na fundusze, podstawy, blok XI). */
    keduPropozycja: (miesiac: string): Promise<ZusPropozycja> =>
      poZapisie(() => req(`/zus/kedu-propozycja?miesiac=${encodeURIComponent(miesiac)}`, undefined, 30000)),
    /** Budowa pliku KEDU 5.7 do importu w Płatniku/ePłatniku (+ walidacja XSD ZUS). */
    kedu: (r: ZusKeduReq): Promise<{ xml: string; walidacja: { ok: boolean; bledy: string[]; pominieta: boolean }; importInfo: string }> =>
      poZapisie(() => req('/zus/kedu', { method: 'POST', ...body(r) }, 30000)),
  },
};

export interface ContractorFull {  id: string;
  nazwa: string;
  nip: string;
  regon?: string;
  adres: string;
  email?: string;
  telefon?: string;
  notatki?: string;
  zrodlo: string;
}

export interface RegistrySubject {
  nazwa: string;
  nip: string;
  regon?: string;
  krs?: string;
  adres: string;
  email?: string;
  statusVat: string;
  pkd: string[];
  zrodla: string[];
}

export interface ViesWynik {
  kraj: string;
  nip: string;
  aktywny: boolean;
  nazwa?: string | null;
  adres?: string | null;
}

export interface GusWynik {
  nazwa: string;
  nip: string;
  regon?: string | null;
  adres: string;
}

/** Urząd skarbowy ze słownika MF (`GET /api/slowniki/urzedy`). */
export interface UrzadSk {
  kod: string;
  nazwa: string;
}

export interface KsefCertyfikatInfo {
  wlasciciel: string;
  nip?: string | null;
  numerSeryjny: string;
  rodzajKlucza: string;
  waznyOd: string;
  waznyDo: string;
  dniDoKonca: number;
  stan: 'wazny' | 'wygasl' | 'przyszly';
  dodano: string;
}

export interface KsefStatus {
  srodowisko: string;
  skonfigurowany: boolean;
  metoda?: 'certyfikat' | 'token' | null;
  certyfikat?: KsefCertyfikatInfo | null;
  api: string;
  aplikacja: string;
}

export interface KsefWysylka {
  ksefNumber?: string | null;
  info?: string;
}

export interface KsefMeta {
  ksefNumber: string;
  invoiceNumber: string;
  issueDate: string;
  seller: { nip: string; name?: string | null };
  netAmount: number;
  grossAmount: number;
  vatAmount: number;
  currency?: string;
}

export interface KsefOdbiorWynik {
  srodowisko: string;
  od: string;
  doDnia: string;
  wynik: { invoices?: KsefMeta[]; hasMore?: boolean; isTruncated?: boolean };
}

export interface JpkPodglad {
  formCode: string;
  schemaVersion: string;
  xml: string;
  walidacja: { ok: boolean; bledy: string[]; pominieta: boolean };
  pominiete?: string[];
  /** Brakujące dane w Ustawieniach (podgląd wstawił placeholdery). Puste = komplet. */
  braki?: string[];
  kwota?: number | null;
  uwaga?: string;
}

export interface JpkWyslijReq {
  miesiac: string;
  kwartalnie: boolean;
  celZlozenia: number;
  nadwyzkaPoprzednia: number;
  osobaFizyczna: boolean;
  imie?: string;
  nazwisko?: string;
  dataUrodzenia?: string;
  telefon?: string;
  kodUrzedu?: string;
  nipLubPesel?: string;
  kwotaPrzychodu: number;
  zwrotTryb: string;
}

export interface JpkWyslijWynik {
  referenceNumber: string;
  kod: number;
  opis: string;
  status: StatusWysylki;
  upo?: string | null;
  pominiete?: string[];
}

export type StatusWysylki = 'przygotowana' | 'wyslana' | 'przyjeta' | 'odrzucona';
export type TypWysylki = 'jpk' | 'zus' | 'pit' | 'ksef';

export interface Wysylka {
  id: string;
  typ: TypWysylki;
  formularz: string;
  okres: string;
  celZlozenia: number;
  status: StatusWysylki;
  zrodlo: 'frank' | 'recznie' | 'ifirma';
  dataWyslania: string;
  numerReferencyjny?: string | null;
  dokumentId?: string | null;
  kodStatusu?: number | null;
  opis?: string | null;
  kwota?: number | null;
  maUpo: boolean;
  maXml: boolean;
}

export interface WysylkaReczna {
  typ: Exclude<TypWysylki, 'ksef'>;
  formularz: string;
  okres: string;
  dataWyslania?: string;
  numerReferencyjny?: string;
  opis?: string;
  celZlozenia?: number;
}

export interface BackupPlik {
  nazwa: string;
  data: string;
  powod: string;
  rozmiar: number;
}

export interface BackupLiczby {
  faktury: number;
  koszty: number;
  kontrahenci: number;
  wysylki: number;
  dodatkowe: number;
  tokenKsef: boolean;
  certyfikatKsef: boolean;
}

export interface ZusPropozycja {
  miesiac: string;
  spoleczne: number;
  zdrowotna: number;
  fp: number;
  razem: number;
  emerytalne: number;
  rentowe: number;
  chorobowe: number;
  wypadkowe: number;
  podstawaEmerytalnaRentowa: number;
  podstawaChorobowa: number;
  podstawaWypadkowa: number;
  podstawaZdrowotna: number;
  stopaWypadkowa: number;
  kodTytulu: string;
  dochodPoprzedniMiesiac: number;
  przychodYtd: number;
  roczne: ZusRoczne | null;
  wakacje: boolean;
  uwaga: string;
}

export interface ZusRoczne {
  rok: number;
  kwota: number;
  podstawa: number;
  skladka: number;
  sumaNaleznych: number;
}

export interface ZusKeduReq {
  miesiac: string;
  emerytalne: number;
  rentowe: number;
  chorobowe: number;
  wypadkowe: number;
  zdrowotna: number;
  fp: number;
  podstawaEmerytalnaRentowa: number;
  podstawaChorobowa: number;
  podstawaWypadkowa: number;
  podstawaZdrowotna: number;
  stopaWypadkowa: number;
  kodTytulu?: string;
  imie?: string;
  nazwisko?: string;
  dochodPoprzedniMiesiac?: number;
  przychodYtd?: number;
  roczne?: ZusRoczne;
  pesel?: string;
  chorobowePlatne?: boolean;
}
