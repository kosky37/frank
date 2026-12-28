import { mikrorachunek, czyNipPoprawny } from '../../src-shared/tax/integrations.js';
import { pitRoczny } from '../../src-shared/tax/pit.js';
import {
  PIT28_ROK_WZORU, policzPit28, porownajZKsiega, wejscieZKsiegi,
  type Darowizna, type PorownanieZKsiega, type RodzajZwolnienia, type WejsciePit28, type WynikPit28,
} from '../../src-shared/tax/pit28.js';
import { zobowiazaniaRoku, type RozliczenieRoku } from '../../src-shared/tax/rok.js';
import type { SalesInvoice, TaxpayerSettings } from '../../src-shared/tax/types.js';
import { brakKursu, round2 } from '../../src-shared/tax/vat.js';
import type { Wysylka } from './api.js';
import { formatDataPL } from './format.js';
import { body, req } from './http.js';
import { poZapisie } from './kolejka.js';
import { czytajMagazyn, useMagazyn, zapiszMagazyn } from './magazyn.js';
import type { Przelew } from './rozliczenie.js';
import { formularzPit, terminDeklaracji } from './deklaracje.js';

export interface AdresZamieszkania {
  wojewodztwo?: string;
  powiat?: string;
  gmina?: string;
  ulica?: string;
  nrDomu?: string;
  nrLokalu?: string;
  miejscowosc?: string;
  kodPocztowy?: string;
}

export interface DanePitRoczne {
  spoleczne?: number;
  zdrowotna?: number;
  wplacone?: number;
  najem85?: number;
  najem125?: number;
  produkty?: number;
  zwolnienieRodzaj?: RodzajZwolnienia;
  zwolnienieKwota?: number;
  dzieci?: string;
  strata?: number;
  terminal?: number;
  darowizny?: Darowizna[];
  rehabilitacja?: number;
  zwrotSwiadczen?: number;
  internet?: number;
  termo?: number;
  ikze?: number;
  zwiazki?: number;
  zabytki?: number;
  inneNazwa?: string;
  inneKwota?: number;
  zwiekszenia?: number;
  zmniejszenia?: number;
  doliczenia?: number;
  zawieszenie?: number;
  zbycie?: number;
  oppKrs?: string;
  oppCel?: string;
  oppZgoda?: boolean;
  kdr?: boolean;
  telefon?: string;
  email?: string;
  iban?: string;
  adres?: AdresZamieszkania;
  korekta?: boolean;
  rodzajKorekty?: 1 | 2;
  uzasadnienie?: string;
}

type DaneLat = Record<string, DanePitRoczne>;

const PUSTE: DaneLat = {};
const BRAK: DanePitRoczne = {};

export function useDanePitRoczne(rok: number): [DanePitRoczne, (zmiana: Partial<DanePitRoczne>) => void] {
  const wszystkie = useMagazyn<DaneLat>('frank-pit-roczny', PUSTE);
  const dane = wszystkie[rok] ?? BRAK;
  return [dane, (zmiana) => {
    const obecne = czytajMagazyn<DaneLat>('frank-pit-roczny', PUSTE);
    zapiszMagazyn('frank-pit-roczny', { ...obecne, [rok]: { ...obecne[rok], ...zmiana } });
  }];
}

export function polaczWejscie(ksiega: WejsciePit28, d: DanePitRoczne): WejsciePit28 {
  return {
    ...ksiega,
    spoleczne: d.spoleczne ?? ksiega.spoleczne,
    zdrowotna: d.zdrowotna ?? ksiega.zdrowotna,
    wplacone: d.wplacone ?? ksiega.wplacone,
    najem85: d.najem85,
    najem125: d.najem125,
    produkty: d.produkty,
    zwolnienie: d.zwolnienieRodzaj
      ? { rodzaj: d.zwolnienieRodzaj, kwota: d.zwolnienieKwota ?? 0, dzieci: (d.dzieci ?? '').split(/[\s,;]+/).filter(Boolean) }
      : undefined,
    strata: d.strata,
    terminal: d.terminal,
    darowizny: d.darowizny,
    rehabilitacja: d.rehabilitacja,
    zwrotSwiadczen: d.zwrotSwiadczen,
    internet: d.internet,
    termo: d.termo,
    ikze: d.ikze,
    zwiazki: d.zwiazki,
    zabytki: d.zabytki,
    inneUlgi: d.inneKwota ? { nazwa: d.inneNazwa ?? '', kwota: d.inneKwota } : undefined,
    zwiekszenia: d.zwiekszenia,
    zmniejszenia: d.zmniejszenia,
    doliczenia: d.doliczenia,
    zawieszenie: d.zawieszenie,
    zbycie: d.zbycie,
    opp: d.oppKrs?.trim() ? { krs: d.oppKrs, cel: d.oppCel, zgoda: d.oppZgoda } : undefined,
    kdr: d.kdr,
    telefon: d.telefon,
    email: d.email,
    iban: d.iban,
    rodzajKorekty: d.korekta ? d.rodzajKorekty ?? 1 : undefined,
  };
}

export interface RoczneRyczalt {
  ksiega: WejsciePit28;
  wynik: WynikPit28;
  porownanie: PorownanieZKsiega;
}

export function roczneRyczalt(r: RozliczenieRoku, settings: TaxpayerSettings, d: DanePitRoczne): RoczneRyczalt {
  const ksiega = wejscieZKsiegi(r, settings);
  const wynik = policzPit28(polaczWejscie(ksiega, d));
  return { ksiega, wynik, porownanie: porownajZKsiega(ksiega, wynik) };
}

export interface RoczneDochodowe {
  przychod: number;
  koszty: number;
  spoleczne: number;
  zdrowotna: number;
  odliczone: number;
  podstawa: number;
  nalezny: number;
  wplacony: number;
  danina: number;
  opis: string;
}

export function roczneDochodowe(r: RozliczenieRoku, settings: TaxpayerSettings, d: DanePitRoczne): RoczneDochodowe {
  const spoleczne = d.spoleczne ?? round2(r.miesiace.reduce((a, m) => a + m.odliczone.spoleczne, 0));
  const zdrowotna = d.zdrowotna ?? round2(r.miesiace.reduce((a, m) => a + m.odliczone.zdrowotna, 0));
  const p = pitRoczny({
    rok: r.rok, przychod: r.przychod, koszty: r.koszty, zusSpoleczneRok: spoleczne, zusZdrowotnaRok: zdrowotna,
    settings, ryczaltSplit: r.ryczaltSplit,
  });
  return {
    przychod: r.przychod, koszty: r.koszty, spoleczne, zdrowotna, odliczone: p.skladkiOdliczone, podstawa: p.podstawa,
    nalezny: Math.round(p.podatek), wplacony: Math.round(d.wplacone ?? r.pitZaliczki), danina: p.danina ?? 0, opis: p.opis,
  };
}

export type StanPunktu = 'ok' | 'uwaga' | 'brak';

export interface Punkt {
  id: string;
  stan: StanPunktu;
  tekst: string;
  opis?: string;
  cel?: 'ustawienia' | 'sprzedaz' | 'terminy' | 'adres';
}

export function brakiAdresu(a: AdresZamieszkania | undefined): string[] {
  const wymagane: [keyof AdresZamieszkania, string][] = [
    ['wojewodztwo', 'województwo'], ['powiat', 'powiat'], ['gmina', 'gmina'], ['miejscowosc', 'miejscowość'], ['nrDomu', 'numer domu'],
  ];
  const braki = wymagane.filter(([k]) => !a?.[k]?.trim()).map(([, n]) => n);
  if (!/^\d{2}-\d{3}$/.test(a?.kodPocztowy?.trim() ?? '')) braki.push('kod pocztowy');
  return braki;
}

export function brakiOsoby(s: TaxpayerSettings): string[] {
  const braki: string[] = [];
  if (!s.wlascicielImie?.trim()) braki.push('imię');
  if (!s.wlascicielNazwisko?.trim()) braki.push('nazwisko');
  if (!/^\d{4}-\d{2}-\d{2}$/.test(s.wlascicielDataUrodzenia ?? '')) braki.push('data urodzenia');
  if (!czyNipPoprawny((s.firmaNip ?? '').replace(/\D/g, ''))) braki.push('NIP');
  if (!s.kodUrzedu?.trim()) braki.push('urząd skarbowy');
  return braki;
}

const MIESIACE = ['I', 'II', 'III', 'IV', 'V', 'VI', 'VII', 'VIII', 'IX', 'X', 'XI', 'XII'];

export function punktyKompletnosci(
  r: RozliczenieRoku, sales: SalesInvoice[], settings: TaxpayerSettings, d: DanePitRoczne,
  odhaczone: Record<string, boolean>, dzis: string,
): Punkt[] {
  const rok = r.rok;
  const punkty: Punkt[] = [];
  const zakonczony = dzis > `${rok}-12-31`;
  punkty.push(zakonczony
    ? { id: 'rok', stan: 'ok', tekst: `Rok ${rok} jest zakończony` }
    : { id: 'rok', stan: 'uwaga', tekst: `Rok ${rok} jeszcze trwa`, opis: 'To wyliczenie wstępne. Zeznanie zapiszesz po 31 grudnia, gdy będą wszystkie faktury.' });

  const wRoku = sales.filter((s) => s.dataSprzedazy.startsWith(`${rok}-`) && s.rodzaj !== 'proforma');
  const robocze = wRoku.filter((s) => s.status === 'robocza').length;
  const bezKursu = wRoku.filter((s) => s.status !== 'robocza' && brakKursu(s)).length;
  const puste = r.miesiace.filter((m) => m.sums.przychodNetto === 0).map((m) => MIESIACE[Number(m.miesiac.slice(5, 7)) - 1]);
  if (robocze > 0) punkty.push({ id: 'robocze', stan: 'uwaga', tekst: `Faktury robocze z tego roku: ${robocze}`, opis: 'Nie wchodzą do przychodu. Wystaw je albo usuń.', cel: 'sprzedaz' });
  if (bezKursu > 0) punkty.push({ id: 'kurs', stan: 'brak', tekst: `Faktury walutowe bez kursu NBP: ${bezKursu}`, opis: 'Bez kursu przychód w złotych jest błędny.', cel: 'sprzedaz' });
  punkty.push(puste.length === 0
    ? { id: 'faktury', stan: 'ok', tekst: 'Każdy miesiąc ma przychód' }
    : { id: 'faktury', stan: 'uwaga', tekst: `Miesiące bez przychodu: ${puste.join(', ')}`, opis: 'Sprawdź, czy nie brakuje faktur.', cel: 'sprzedaz' });

  if (d.spoleczne !== undefined || d.zdrowotna !== undefined) {
    punkty.push({ id: 'zus', stan: 'ok', tekst: 'Kwoty zapłaconych składek ZUS wpisane przez Ciebie' });
  } else {
    const zus = r.miesiace.map((m) => `${m.miesiac}-zus`).filter((id) => !odhaczone[id]);
    punkty.push(zus.length === 0
      ? { id: 'zus', stan: 'ok', tekst: 'Składki ZUS odhaczone jako zapłacone' }
      : { id: 'zus', stan: 'uwaga', tekst: `Przelewy ZUS nieoznaczone jako zapłacone: ${zus.length}`, opis: 'Odliczasz tylko składki zapłacone w tym roku. Sprawdź kwoty w kroku 2.', cel: 'terminy' });
  }
  if (d.wplacone !== undefined) {
    punkty.push({ id: 'pit', stan: 'ok', tekst: 'Kwota wpłaconego podatku wpisana przez Ciebie' });
  } else {
    const pit = zobowiazaniaRoku(r).filter((z) => z.rodzaj === 'pit' && z.kwota > 0 && !odhaczone[z.id]);
    punkty.push(pit.length === 0
      ? { id: 'pit', stan: 'ok', tekst: 'Podatek za wszystkie okresy odhaczony jako zapłacony' }
      : { id: 'pit', stan: 'uwaga', tekst: `Wpłaty PIT nieoznaczone jako zapłacone: ${pit.length}`, opis: `Frank przyjmuje, że zapłacisz wszystkie okresy, ostatni do ${formatDataPL(`${rok + 1}-01-20`)}.`, cel: 'terminy' });
  }

  const osoba = brakiOsoby(settings);
  punkty.push(osoba.length === 0
    ? { id: 'osoba', stan: 'ok', tekst: 'Dane podatnika i urząd skarbowy' }
    : { id: 'osoba', stan: 'brak', tekst: `Brakuje danych: ${osoba.join(', ')}`, cel: 'ustawienia' });
  if (settings.formaOpodatkowania === 'ryczalt') {
    const adres = brakiAdresu(d.adres);
    punkty.push(adres.length === 0
      ? { id: 'adres', stan: 'ok', tekst: 'Adres zamieszkania' }
      : { id: 'adres', stan: 'brak', tekst: `Adres zamieszkania, brakuje: ${adres.join(', ')}`, cel: 'adres' });
  }
  return punkty;
}

export function przelewRoczny(rok: number, kwota: number, settings: TaxpayerSettings): Przelew | null {
  const nip = (settings.firmaNip ?? '').replace(/\D/g, '');
  if (!czyNipPoprawny(nip) || kwota <= 0) return null;
  return {
    odbiorca: 'Urząd Skarbowy (mikrorachunek)',
    rachunek: mikrorachunek(nip),
    kwota,
    tytul: `N${nip} ${String(rok).slice(2)}R ${formularzPit(settings)}`,
  };
}

export function terminyZeznania(rok: number): { od: string; do: string } {
  return { od: `${rok + 1}-02-15`, do: terminDeklaracji('pit', String(rok)) };
}

export function przychodAutoryzujacy(settings: Pick<TaxpayerSettings, 'autoryzacjaPrzychod' | 'autoryzacjaPrzychodRok'>, rok: number): number | null {
  return settings.autoryzacjaPrzychodRok === rok ? settings.autoryzacjaPrzychod ?? null : null;
}

export function maWzor(settings: Pick<TaxpayerSettings, 'formaOpodatkowania'>, rok: number): boolean {
  return settings.formaOpodatkowania === 'ryczalt' && rok === PIT28_ROK_WZORU;
}

export function wartosciTekst(rok: number, wynik: WynikPit28): string {
  return [`PIT-28 za ${rok}`, ...wynik.pozycje.map((p) => `${p.pole.replace('_', '.')}\t${p.nazwa}\t${p.kwota.toFixed(2)}`)].join('\n');
}

interface ZeznanieReq {
  formularz: string;
  rok: number;
  pola: WynikPit28['pola'];
  pitO: WynikPit28['pitO'] | null;
  adres: AdresZamieszkania;
  celZlozenia: 1 | 2;
  uzasadnienie: string | null;
}

export function zadanieZeznania(rok: number, wynik: WynikPit28, d: DanePitRoczne): ZeznanieReq {
  return {
    formularz: 'PIT-28', rok, pola: wynik.pola, pitO: wynik.pitO ?? null, adres: d.adres ?? {},
    celZlozenia: d.korekta ? 2 : 1, uzasadnienie: d.korekta && d.uzasadnienie?.trim() ? d.uzasadnienie.trim() : null,
  };
}

export interface PodgladZeznania {
  xml: string;
  walidacja: { ok: boolean; bledy: string[]; pominieta: boolean };
}

export const apiPitRoczny = {
  podglad: (z: ZeznanieReq): Promise<PodgladZeznania> =>
    poZapisie(() => req('/pit/roczny/podglad', { method: 'POST', ...body(z) }, 30000)),
  zapisz: (z: ZeznanieReq): Promise<{ wpis: Wysylka; xml: string }> =>
    poZapisie(() => req('/pit/roczny/zapisz', { method: 'POST', ...body(z) }, 30000)),
  bramka: (): Promise<{ testowa: boolean }> => req('/pit/roczny/bramka'),
  wyslij: (z: ZeznanieReq, przychod: number): Promise<Wysylka> =>
    poZapisie(() => req('/pit/roczny/wyslij', { method: 'POST', ...body({ zeznanie: z, przychod, potwierdzam: true }) }, 240000)),
  potwierdz: (p: {
    formularz: string; rok: number; dataWyslania: string; numerReferencyjny?: string; maUpo: boolean; upo?: string; celZlozenia: 1 | 2;
  }): Promise<Wysylka> => req('/pit/roczny/potwierdzenie', { method: 'POST', ...body(p) }, 30000),
};
