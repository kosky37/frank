import type { TaxpayerSettings } from './types.js';

export type KluczStawki =
  | 'liniowyZdrowotnaLimitRoczny'
  | 'zusDuzySpoleczne'
  | 'zusDuzyFP'
  | 'zusZdrowotnaMinLiniowy'
  | 'ryczaltZdrowotnaTiers'
  | 'vatLimitZwolnienia'
  | 'ryczaltLimitWejscia'
  | 'zusPreferencyjnySpoleczne'
  | 'placaMinimalna'
  | 'przecietnePrognozowane';

export interface NieogloszonaStawka {
  klucz: KluczStawki;
  zRoku: number;
  opis: string;
}

export interface Rates2026 {
  rok: number;
  nieogloszone: NieogloszonaStawka[];
  skalaProg: number; // 120 000
  skalaStawka1: number; // 0.12
  skalaStawka2: number; // 0.32
  kwotaWolna: number; // 30 000
  kwotaZmniejszajaca: number; // 3 600
  liniowyStawka: number; // 0.19
  /** limit odliczenia składki zdrowotnej na liniowym (roczny) — 14 100 w 2026 */
  liniowyZdrowotnaLimitRoczny: number;
  /** ryczałt IT */
  ryczaltIT: number; // 0.12
  vatStandard: number; // 0.23
  /** pojazd mieszany: % VAT do odliczenia i % kosztu PIT */
  pojazdMieszanyVat: number; // 0.5
  pojazdMieszanyPit: number; // 0.75
  zusDuzySpoleczne: number; // em+rent+chor+wypad od bazy 5 652 = 1 788,29
  zusDuzyFP: number; // 2,45% od 5 652 = 138,47
  zusZdrowotnaMinLiniowy: number; // 432,54 (od II; styczeń 314,96)
  zusZdrowotnaMinRyczalt: number; // jw. (ryczałt ma własne tieri — patrz niżej)
  /** zdrowotna minimalna w styczniu (stary rok składkowy) */
  zusZdrowotnaMinStyczen: number; // 314,96
  /** zdrowotna ryczałt wg przychodu rocznego (przychód − społeczne): ≤60k / ≤300k / >300k */
  ryczaltZdrowotnaTiers: [number, number, number]; // [498.35, 830.58, 1495.04]
  przecietneIvKwartal: number;
  /** limit zwolnienia podmiotowego VAT (od 1.01.2026: 240k, wcześniej 200k) */
  vatLimitZwolnienia: number;
  /** limit wejścia w ryczałt: 2M € = 8 517 200 zł */
  ryczaltLimitWejscia: number;
  /** danina solidarnościowa: próg + stawka */
  daninaProg: number; // 1 000 000
  daninaStawka: number; // 0.04
  /** preferencyjny ZUS: społeczne bez FP (~456,18 z chorobowym) */
  zusPreferencyjnySpoleczne: number;
  /** płaca minimalna (próg FP) */
  placaMinimalna: number;
  /** przeciętne prognozowane (baza dużego ZUS = 60%) */
  przecietnePrognozowane: number;
  /** preferencyjna podstawa (30% płacy min) */
  preferencyjnaBaza: number;
  /** stopa składek em+rent+chor+wyp od podstawy (~31,64%) */
  zusStopaSpol: number;
  /** stopa FP+FS (2,45%, tylko podstawa ≥ płaca min) */
  zusStopaFP: number;
  /** stopa wypadkowej samodzielnego (1,67%, wchodzi w zusStopaSpol) */
  wypadkowaStopa: number;
  /** cap amortyzacji/leasingu aut wprowadzonych od 2026: EV / <50g / spalinowe */
  autoCapEv: number;
  autoCapNiskoemisyjne: number;
  autoCapSpalinowe: number;
}

export const RATES_2026: Rates2026 = {
  rok: 2026,
  nieogloszone: [],
  skalaProg: 120000,
  skalaStawka1: 0.12,
  skalaStawka2: 0.32,
  kwotaWolna: 30000,
  kwotaZmniejszajaca: 3600,
  liniowyStawka: 0.19,
  liniowyZdrowotnaLimitRoczny: 14100,
  ryczaltIT: 0.12,
  vatStandard: 0.23,
  pojazdMieszanyVat: 0.5,
  pojazdMieszanyPit: 0.75,
  zusDuzySpoleczne: 1788.29,
  zusDuzyFP: 138.47,
  zusZdrowotnaMinLiniowy: 432.54,
  zusZdrowotnaMinRyczalt: 432.54,
  zusZdrowotnaMinStyczen: 314.96,
  ryczaltZdrowotnaTiers: [498.35, 830.58, 1495.04],
  przecietneIvKwartal: 9228.64,
  vatLimitZwolnienia: 240000,
  ryczaltLimitWejscia: 8517200,
  daninaProg: 1000000,
  daninaStawka: 0.04,
  zusPreferencyjnySpoleczne: 456.18,
  placaMinimalna: 4806,
  przecietnePrognozowane: 9420,
  preferencyjnaBaza: 1441.8,
  zusStopaSpol: 0.3164,
  zusStopaFP: 0.0245,
  wypadkowaStopa: 0.0167,
  autoCapEv: 225000,
  autoCapNiskoemisyjne: 150000,
  autoCapSpalinowe: 100000,
};

export const RATES_2025: Rates2026 = {
  ...RATES_2026,
  rok: 2025,
  liniowyZdrowotnaLimitRoczny: 12900,
  placaMinimalna: 4666,
  przecietnePrognozowane: 8673,
  preferencyjnaBaza: 1399.8,
  zusDuzySpoleczne: 1646.47,
  zusDuzyFP: 127.49,
  zusPreferencyjnySpoleczne: 442.9,
  ryczaltLimitWejscia: 8569200,
  zusZdrowotnaMinLiniowy: 314.96,
  zusZdrowotnaMinRyczalt: 314.96,
  zusZdrowotnaMinStyczen: 381.78,
  ryczaltZdrowotnaTiers: [461.66, 769.43, 1384.97],
  przecietneIvKwartal: 8549.18,
  vatLimitZwolnienia: 200000,
};

export const RATES_2027: Rates2026 = {
  ...RATES_2026,
  rok: 2027,
  liniowyZdrowotnaLimitRoczny: 15100,
  zusDuzySpoleczne: 1904.66,
  zusDuzyFP: 147.49,
  zusZdrowotnaMinLiniowy: 445.5,
  zusZdrowotnaMinRyczalt: 445.5,
  zusZdrowotnaMinStyczen: 432.54,
  ryczaltLimitWejscia: 8754000,
  zusPreferencyjnySpoleczne: 469.85,
  placaMinimalna: 4950,
  przecietnePrognozowane: 10033,
  preferencyjnaBaza: 1485,
  nieogloszone: [
    {
      klucz: 'ryczaltZdrowotnaTiers',
      zRoku: 2026,
      opis: 'Zdrowotna ryczałtu: GUS ogłosi przeciętne wynagrodzenie za IV kwartał 2026 około 22 stycznia 2027; nowe kwoty obowiązują od składki za styczeń.',
    },
    {
      klucz: 'zusDuzyFP',
      zRoku: 2026,
      opis: 'Fundusz Pracy: podstawa jest już na 2027, a stopa 2,45% z 2026, bo ustawa budżetowa na 2027 nie ukazała się jeszcze w Dzienniku Ustaw.',
    },
  ],
};

export const TABELE_STAWEK: readonly Rates2026[] = [RATES_2025, RATES_2026, RATES_2027];

const KLUCZE_ROCZNE: readonly KluczStawki[] = [
  'liniowyZdrowotnaLimitRoczny',
  'zusDuzySpoleczne',
  'zusDuzyFP',
  'zusZdrowotnaMinLiniowy',
  'ryczaltZdrowotnaTiers',
  'vatLimitZwolnienia',
  'ryczaltLimitWejscia',
  'zusPreferencyjnySpoleczne',
  'placaMinimalna',
  'przecietnePrognozowane',
];

export function stawkiNaRok(rok: number): Rates2026 {
  if (!Number.isFinite(rok) || rok <= 0) return RATES_2026;
  const pierwsza = TABELE_STAWEK[0];
  const ostatnia = TABELE_STAWEK[TABELE_STAWEK.length - 1];
  if (rok <= pierwsza.rok) return pierwsza;
  if (rok <= ostatnia.rok) return TABELE_STAWEK.find((t) => t.rok === rok) ?? ostatnia;
  return {
    ...ostatnia,
    rok,
    zusZdrowotnaMinStyczen: rok === ostatnia.rok + 1 ? ostatnia.zusZdrowotnaMinLiniowy : ostatnia.zusZdrowotnaMinStyczen,
    nieogloszone: KLUCZE_ROCZNE.map((klucz) => ({
      klucz,
      zRoku: ostatnia.nieogloszone.find((n) => n.klucz === klucz)?.zRoku ?? ostatnia.rok,
      opis: `Brak tabeli stawek na ${rok} — uzupełnij ją po ogłoszeniu nowych kwot.`,
    })),
  };
}

export function stawkiMiesiaca(miesiac: string): Rates2026 {
  return stawkiNaRok(Number(miesiac.slice(0, 4)));
}

export function stawkaZRoku(stawki: Rates2026, klucz: KluczStawki): number | null {
  return stawki.nieogloszone.find((n) => n.klucz === klucz)?.zRoku ?? null;
}

export const DEFAULT_SETTINGS: TaxpayerSettings = {
  formaOpodatkowania: 'liniowy',
  stawkaRyczaltu: 0.12,
  vatowiec: true,
  okresVat: 'miesieczny',
  zaliczkaPit: 'miesieczna',
  zusSpoleczneMies: 1788.29,
  zusZdrowotnaMies: 432.54,
  zusFPMies: 138.47,
  zusSchemat: 'duzy',
  uzytkowaniePojazdu: 'mieszany',
  vat26Zgloszony: false,
};
