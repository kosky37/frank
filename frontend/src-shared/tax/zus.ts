import type { TaxpayerSettings } from './types.js';
import { RATES_2026, TABELE_STAWEK, stawkiMiesiaca, stawkiNaRok, type NieogloszonaStawka, type Rates2026 } from './rates2026.js';
import { round2 } from './vat.js';

export interface ZusResult {
  spoleczne: number;
  zdrowotna: number;
  fp: number;
  razem: number;
  opis: string;
}

/** Minimalna zdrowotna dla danego miesiąca (yyyy-mm). */
export function zdrowotnaMin(miesiac: string, fallback: number): number {
  const r = stawkiMiesiaca(miesiac);
  if (miesiac.endsWith('-01')) return r.zusZdrowotnaMinStyczen;
  if (TABELE_STAWEK.some((t) => rowne(t.zusZdrowotnaMinLiniowy, fallback))) return r.zusZdrowotnaMinLiniowy;
  return Math.max(fallback, r.zusZdrowotnaMinLiniowy);
}

function rowne(a: number, b: number): boolean {
  return Math.abs(a - b) < 0.05;
}

export function ryczaltZdrowotna(
  przychodRocznyPoSpolecznych: number,
  tiers: [number, number, number] = RATES_2026.ryczaltZdrowotnaTiers,
): number {
  const [t1, t2, t3] = tiers;
  if (przychodRocznyPoSpolecznych <= 60000) return t1;
  if (przychodRocznyPoSpolecznych <= 300000) return t2;
  return t3;
}

const STOPA_EMERYTALNA = 0.1952;
const STOPA_RENTOWA = 0.08;
const STOPA_CHOROBOWA = 0.0245;

export function spoleczneOdPodstawy(podstawa: number, chorobowe: boolean): number {
  const c = (stopa: number) => round2(podstawa * stopa);
  return round2(
    c(STOPA_EMERYTALNA) + c(STOPA_RENTOWA) + c(RATES_2026.wypadkowaStopa) + (chorobowe ? c(STOPA_CHOROBOWA) : 0),
  );
}

export function podstawaDuzegoZus(r: Rates2026): number {
  return round2(r.przecietnePrognozowane * 0.6);
}

function podstawaSchematu(schemat: TaxpayerSettings['zusSchemat'], r: Rates2026): number | undefined {
  if (schemat === 'duzy') return podstawaDuzegoZus(r);
  if (schemat === 'preferencyjny') return r.preferencyjnaBaza;
  return undefined;
}

export function rozpoznaneChorobowe(settings: TaxpayerSettings): boolean | undefined {
  for (const r of TABELE_STAWEK) {
    const podstawa = podstawaSchematu(settings.zusSchemat, r);
    if (podstawa === undefined) return undefined;
    for (const chorobowe of [false, true]) {
      if (rowne(spoleczneOdPodstawy(podstawa, chorobowe), settings.zusSpoleczneMies)) return chorobowe;
    }
  }
  return undefined;
}

export function spoleczneNaRok(settings: TaxpayerSettings, rok: number): number {
  const cel = podstawaSchematu(settings.zusSchemat, stawkiNaRok(rok));
  const chorobowe = rozpoznaneChorobowe(settings);
  if (cel === undefined || chorobowe === undefined) return round2(settings.zusSpoleczneMies);
  return spoleczneOdPodstawy(cel, chorobowe);
}

export function fpNaRok(settings: TaxpayerSettings, rok: number): number {
  const kwota = round2(settings.zusFPMies);
  if (settings.zusSchemat !== 'duzy') return kwota;
  const fp = (r: Rates2026): number => fpNalezny(podstawaDuzegoZus(r), r.zusStopaFP, r.placaMinimalna);
  return TABELE_STAWEK.some((r) => rowne(fp(r), kwota)) ? fp(stawkiNaRok(rok)) : kwota;
}

export function progRyczaltuNaRok(kwota: number, rok: number): number {
  for (const r of TABELE_STAWEK) {
    const i = r.ryczaltZdrowotnaTiers.findIndex((t) => rowne(t, kwota));
    if (i >= 0) return stawkiNaRok(rok).ryczaltZdrowotnaTiers[i];
  }
  return round2(kwota);
}

export function nieogloszoneDla(settings: TaxpayerSettings, rok: number): NieogloszonaStawka[] {
  const { nieogloszone } = stawkiNaRok(rok);
  if (rok > TABELE_STAWEK[TABELE_STAWEK.length - 1].rok) return nieogloszone.slice(0, 1);
  return nieogloszone.filter((n) => {
    if (n.klucz === 'ryczaltZdrowotnaTiers') return settings.formaOpodatkowania === 'ryczalt';
    if (n.klucz === 'zusDuzyFP') return settings.zusFPMies > 0 && settings.zusSchemat !== 'start' && settings.zusSchemat !== 'ulgowy';
    return true;
  });
}

export function pelnyZusNaRok(
  settings: TaxpayerSettings,
  stawki: Rates2026,
): Pick<TaxpayerSettings, 'zusSchemat' | 'zusSpoleczneMies' | 'zusFPMies' | 'zusZdrowotnaMies'> {
  const bezChorobowego = rozpoznaneChorobowe(settings) === false;
  return {
    zusSchemat: 'duzy',
    zusSpoleczneMies: bezChorobowego ? spoleczneOdPodstawy(podstawaDuzegoZus(stawki), false) : stawki.zusDuzySpoleczne,
    zusFPMies: stawki.zusDuzyFP,
    zusZdrowotnaMies: settings.formaOpodatkowania === 'ryczalt'
      ? progRyczaltuNaRok(settings.zusZdrowotnaMies, stawki.rok)
      : stawki.zusZdrowotnaMinLiniowy,
  };
}

/** Kod tytułu ubezpieczenia dla schematu ZUS (do DRA). */
export function zusKodTytulu(schemat: TaxpayerSettings['zusSchemat']): string {
  switch (schemat) {
    case 'start':
    case 'ulgowy':
      return '05 40';
    case 'preferencyjny':
      return '05 70';
    case 'maly_plus':
    case 'maly':
      return '05 90';
    default:
      return '05 10';
  }
}

export function zusMiesieczny(
  settings: TaxpayerSettings,
  dochodMies?: number,
  przychodMies?: number,
  miesiac = '',
  przychodRocznyPoSpolecznych?: number,
): ZusResult {
  const start = settings.zusSchemat === 'start' || settings.zusSchemat === 'ulgowy';
  // Wakacje składkowe: 1 miesiąc w roku bez społecznych i FP, zdrowotna zostaje.
  const wakacje = miesiac !== '' && settings.wakacjeSkladkoweMiesiac === miesiac;
  const rokMiesiaca = Number(miesiac.slice(0, 4));
  const spoleczne = wakacje || start ? 0 : rokMiesiaca > 0 ? spoleczneNaRok(settings, rokMiesiaca) : round2(settings.zusSpoleczneMies);
  const fp = wakacje || start ? 0 : rokMiesiaca > 0 ? fpNaRok(settings, rokMiesiaca) : round2(settings.zusFPMies);
  let zdrowotna: number;
  let opis: string;
  if (settings.formaOpodatkowania === 'skala') {
    // 9% dochodu, min. wg miesiąca (styczeń po stawce poprzedniego roku składkowego)
    const base = dochodMies ?? 0;
    const min = miesiac ? zdrowotnaMin(miesiac, settings.zusZdrowotnaMies) : settings.zusZdrowotnaMies;
    zdrowotna = Math.max(min, round2(base * 0.09));
    opis = 'Zdrowotna skala: 9% dochodu (min. ustawieniowe)';
  } else if (settings.formaOpodatkowania === 'liniowy') {
    const base = dochodMies ?? 0;
    const min = miesiac ? zdrowotnaMin(miesiac, settings.zusZdrowotnaMies) : settings.zusZdrowotnaMies;
    zdrowotna = Math.max(min, round2(base * 0.049));
    opis = 'Zdrowotna liniowa: 4,9% dochodu (min. ustawieniowe)';
  } else {
    // ryczałt: tier z przychodu rocznego gdy znany, inaczej wartość z Ustawień
    void przychodMies;
    if (typeof przychodRocznyPoSpolecznych === 'number') {
      const { ryczaltZdrowotnaTiers } = stawkiNaRok(rokMiesiaca);
      zdrowotna = ryczaltZdrowotna(przychodRocznyPoSpolecznych, ryczaltZdrowotnaTiers);
      opis = `Zdrowotna ryczałt: tier z przychodu rocznego (${ryczaltZdrowotnaTiers.map((t) => Math.round(t)).join('/')})`;
    } else {
      zdrowotna = rokMiesiaca > 0 ? progRyczaltuNaRok(settings.zusZdrowotnaMies, rokMiesiaca) : round2(settings.zusZdrowotnaMies);
      opis = 'Zdrowotna ryczałt: wg przedziału przychodu (wartość z Ustawień)';
    }
  }
  if (start) opis = `Ulga na start: tylko zdrowotna (6 mies.). ${opis}`;
  return { spoleczne, zdrowotna, fp, razem: round2(spoleczne + zdrowotna + fp), opis: wakacje ? `${opis} + wakacje składkowe` : opis };
}

export interface RocznyZus {
  spoleczne: number;
  zdrowotna: number;
  fp: number;
  razem: number;
}

/**
 * Szacunkowy roczny ZUS dla danej formy (do porównywarki pełnego obciążenia).
 * Zdrowotna: skala 9% dochodu / liniowy 4,9% / ryczałt tier z przychodu (min. roczne).
 * Wakacje odejmują 1 miesiąc społecznych + FP. `miesiace` = liczba mies. YTD (domyślnie 12).
 */
export function rocznyZusForma(
  forma: TaxpayerSettings['formaOpodatkowania'],
  dochodRoczny: number,
  przychodRocznyPoSpolecznych: number,
  spoleczneMies: number,
  fpMies: number,
  zdrowMinMies: number,
  wakacje = false,
  miesiace = 12,
  rok = RATES_2026.rok,
): RocznyZus {
  const m = Math.max(1, Math.min(12, Math.round(miesiace) || 12));
  const miesSpol = wakacje ? Math.max(0, m - 1) : m;
  const spoleczne = round2(spoleczneMies * miesSpol);
  const fp = round2(fpMies * miesSpol);
  const minRok = round2(zdrowMinMies * m);
  let zdrowotna: number;
  if (forma === 'skala') zdrowotna = Math.max(minRok, round2(dochodRoczny * 0.09));
  else if (forma === 'liniowy') zdrowotna = Math.max(minRok, round2(dochodRoczny * 0.049));
  else zdrowotna = round2(ryczaltZdrowotna(przychodRocznyPoSpolecznych, stawkiNaRok(rok).ryczaltZdrowotnaTiers) * m);
  return { spoleczne, zdrowotna, fp, razem: round2(spoleczne + zdrowotna + fp) };
}

/**
 * Składki z wyliczenia schematu (przycisk „Podstaw wyliczenie schematu” w Ustawieniach).
 * Preferencyjny: podstawa 30% płacy min, bez FP (24 mies.). Mały ZUS Plus: podstawa =
 * połowa śr. mies. dochodu, w widełkach [30% płacy min, 60% prognozy] (36 mies. w 60 mies.).
 */
export function skladkiSchematu(
  schemat: TaxpayerSettings['zusSchemat'],
  sredniDochodMiesieczny = 0,
  rok = RATES_2026.rok,
): { spoleczne: number; fp: number; podstawa: number; opis: string } {
  const r = stawkiNaRok(rok);
  if (schemat === 'preferencyjny') {
    return {
      spoleczne: r.zusPreferencyjnySpoleczne,
      fp: 0,
      podstawa: r.preferencyjnaBaza,
      opis: 'Preferencyjny: podstawa 30% płacy min, bez FP (24 mies.)',
    };
  }
  if (schemat === 'maly_plus' || schemat === 'maly') {
    const minPodstawa = round2(r.placaMinimalna * 0.3);
    const maxPodstawa = podstawaDuzegoZus(r);
    const podstawa = Math.min(maxPodstawa, Math.max(minPodstawa, round2(sredniDochodMiesieczny * 0.5)));
    return {
      spoleczne: round2(podstawa * r.zusStopaSpol),
      fp: fpNalezny(podstawa, r.zusStopaFP, r.placaMinimalna),
      podstawa,
      opis: 'Mały ZUS Plus: podstawa = połowa śr. dochodu (36 mies. w 60 mies.)',
    };
  }
  if (schemat === 'duzy') {
    return {
      spoleczne: r.zusDuzySpoleczne,
      fp: r.zusDuzyFP,
      podstawa: podstawaDuzegoZus(r),
      opis: 'Duży ZUS: pełna podstawa 60% prognozy',
    };
  }
  return { spoleczne: 0, fp: 0, podstawa: 0, opis: 'Ulga na start: tylko zdrowotna (6 mies.)' };
}

/** FP (+FS) 2,45% tylko gdy podstawa ≥ płaca minimalna — inaczej 0. */
export function fpNalezny(
  podstawa: number,
  stopa = RATES_2026.zusStopaFP,
  prog = RATES_2026.placaMinimalna,
): number {
  if (!(podstawa >= prog)) return 0;
  return round2(podstawa * stopa);
}

/**
 * Roczne rozliczenie zdrowotnej ryczałtowca: należna (9% podstawy rocznej) vs zapłacona.
 * Dodatnia różnica = dopłata (DRA za kwiecień do 20 V), ujemna = wniosek o zwrot do 1 VI.
 */
export function rozliczenieZdrowotnejRyczalt(
  przychodRoczny: number,
  spoleczneRoczne: number,
  zaplacone: number,
  rok = RATES_2026.rok,
  miesiace = 12,
): { miesieczna: number; naleznaRok: number; roznica: number } {
  const { ryczaltZdrowotnaTiers: tiers, przecietneIvKwartal } = stawkiNaRok(rok);
  const miesieczna = ryczaltZdrowotna(Math.max(0, round2(przychodRoczny - spoleczneRoczne)), tiers);
  const podstawa = round2(przecietneIvKwartal * [0.6, 1, 1.8][tiers.indexOf(miesieczna)]);
  const naleznaRok = round2(round2(podstawa * miesiace) * 0.09);
  const roznica = round2(naleznaRok - zaplacone);
  return { miesieczna, naleznaRok, roznica: roznica === 0 ? 0 : roznica };
}
