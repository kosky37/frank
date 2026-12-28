import type { RozliczenieRoku } from './rok.js';
import type { TaxpayerSettings } from './types.js';
import { round2 } from './vat.js';

export const PIT28_ROK_WZORU = 2026;

export const PIT28_LIMITY = {
  zwolnienie: 85528,
  internet: 760,
  termo: 53000,
  ikze: 16956,
  zwiazki: 840,
  najemProg: 100000,
  darowiznyUdzial: 0.06,
} as const;

export type CelDarowizny = 'opp' | 'kult' | 'krew' | 'ksztalcenie' | 'palac' | 'koscielna';

export interface Darowizna {
  cel: CelDarowizny;
  nazwa: string;
  identyfikator: string;
  kraj: string;
  kwota: number;
}

export type RodzajZwolnienia = 'powrot' | 'rodzina' | 'senior';

export interface OkresRyczaltu {
  miesiac: number;
  kwota: number;
}

export interface WejsciePit28 {
  rok: number;
  przychody: { stawka: number; przychod: number }[];
  spoleczne: number;
  zdrowotna: number;
  okresy: OkresRyczaltu[];
  kwartalnie: boolean;
  wplacone: number;
  najem85?: number;
  najem125?: number;
  produkty?: number;
  zwolnienie?: { rodzaj: RodzajZwolnienia; kwota: number; dzieci?: string[] };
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
  inneUlgi?: { nazwa: string; kwota: number };
  zwiekszenia?: number;
  zmniejszenia?: number;
  doliczenia?: number;
  zawieszenie?: number;
  zbycie?: number;
  opp?: { krs: string; cel?: string; zgoda?: boolean };
  kdr?: boolean;
  telefon?: string;
  email?: string;
  iban?: string;
  rodzajKorekty?: 1 | 2;
}

export type WartoscPola = number | string;
export type Pola = Record<string, WartoscPola>;

export type Sekcja = 'przychody' | 'odliczenia' | 'podstawa' | 'podatek' | 'rozliczenie';

export interface Pozycja {
  sekcja: Sekcja;
  pole: string;
  nazwa: string;
  kwota: number;
  skad: string;
}

export interface ZalacznikPitO {
  pola: Pola;
  darowizny: { nazwa: string; identyfikator: string; kraj: string; kwota: number }[];
  dzieci: string[];
}

export interface WynikPit28 {
  rok: number;
  pola: Pola;
  pitO?: ZalacznikPitO;
  pozycje: Pozycja[];
  bledy: string[];
  uwagi: string[];
  przychod: number;
  odliczenia: number;
  nalezny: number;
  wplacony: number;
  doZaplaty: number;
  nadplata: number;
}

interface Kolumna {
  stawka: number;
  opis: string;
  wlasna?: number;
  razem: number;
  udzial: number;
  odliczenie: number;
  zdrowotna?: number;
  poOdliczeniach: number;
  zmiana?: number;
  podstawa: number;
  ryczalt: number;
  najem?: boolean;
}

const KOLUMNY: Kolumna[] = [
  { stawka: 0.02, opis: '2%', razem: 51, udzial: 75, odliczenie: 108, poOdliczeniach: 131, zmiana: 0, podstawa: 196, ryczalt: 211 },
  { stawka: 0.03, opis: '3%', wlasna: 26, razem: 52, udzial: 76, odliczenie: 109, zdrowotna: 121, poOdliczeniach: 132, zmiana: 1, podstawa: 197, ryczalt: 212 },
  { stawka: 0.055, opis: '5,5%', wlasna: 27, razem: 53, udzial: 77, odliczenie: 110, zdrowotna: 122, poOdliczeniach: 133, zmiana: 2, podstawa: 198, ryczalt: 213 },
  { stawka: 0.085, opis: '8,5% (najem)', razem: 54, udzial: 78, odliczenie: 111, poOdliczeniach: 134, podstawa: 199, ryczalt: 214, najem: true },
  { stawka: 0.085, opis: '8,5%', wlasna: 28, razem: 55, udzial: 79, odliczenie: 112, zdrowotna: 123, poOdliczeniach: 135, zmiana: 3, podstawa: 200, ryczalt: 215 },
  { stawka: 0.1, opis: '10%', wlasna: 29, razem: 56, udzial: 80, odliczenie: 113, zdrowotna: 124, poOdliczeniach: 136, zmiana: 4, podstawa: 201, ryczalt: 216 },
  { stawka: 0.12, opis: '12%', wlasna: 30, razem: 57, udzial: 81, odliczenie: 114, zdrowotna: 125, poOdliczeniach: 137, zmiana: 5, podstawa: 202, ryczalt: 217 },
  { stawka: 0.125, opis: '12,5% (najem)', razem: 58, udzial: 82, odliczenie: 115, poOdliczeniach: 138, podstawa: 203, ryczalt: 218, najem: true },
  { stawka: 0.125, opis: '12,5%', wlasna: 31, razem: 59, udzial: 83, odliczenie: 116, zdrowotna: 126, poOdliczeniach: 139, zmiana: 6, podstawa: 204, ryczalt: 219 },
  { stawka: 0.14, opis: '14%', wlasna: 32, razem: 60, udzial: 84, odliczenie: 117, zdrowotna: 127, poOdliczeniach: 140, zmiana: 7, podstawa: 205, ryczalt: 220 },
  { stawka: 0.15, opis: '15%', wlasna: 33, razem: 61, udzial: 85, odliczenie: 118, zdrowotna: 128, poOdliczeniach: 141, zmiana: 8, podstawa: 206, ryczalt: 221 },
  { stawka: 0.17, opis: '17%', wlasna: 34, razem: 62, udzial: 86, odliczenie: 119, zdrowotna: 129, poOdliczeniach: 142, zmiana: 9, podstawa: 207, ryczalt: 222 },
];

const ZWIEKSZENIE_OD = 146;
const ZMNIEJSZENIE_OD = 159;
const PO_ZMIANACH_OD = 172;

const ZWOLNIENIA: Record<RodzajZwolnienia, { pole: number; nazwa: string }> = {
  powrot: { pole: 20, nazwa: 'Ulga na powrót' },
  rodzina: { pole: 22, nazwa: 'Ulga dla rodzin 4+' },
  senior: { pole: 24, nazwa: 'Ulga dla pracujących seniorów' },
};

const CELE_DAROWIZN: Record<CelDarowizny, { pole: number; limitowana: boolean }> = {
  opp: { pole: 11, limitowana: true },
  kult: { pole: 13, limitowana: true },
  krew: { pole: 15, limitowana: true },
  ksztalcenie: { pole: 17, limitowana: true },
  palac: { pole: 19, limitowana: true },
  koscielna: { pole: 21, limitowana: false },
};

function suma(liczby: number[]): number {
  return round2(liczby.reduce((a, x) => a + x, 0));
}

function kwota(v: number | undefined): number {
  return typeof v === 'number' && Number.isFinite(v) ? Math.max(0, round2(v)) : 0;
}

function zl(v: number): string {
  return `${v.toFixed(2).replace(/\B(?=(\d{3})+\.)/g, ' ').replace('.', ',')} zł`;
}

function indeksNajwiekszej(wagi: number[]): number {
  return wagi.reduce((best, x, i) => (x > wagi[best] ? i : best), 0);
}

export function udzialyProcentowe(wagi: number[]): number[] {
  const razem = suma(wagi);
  if (razem <= 0) return wagi.map(() => 0);
  const udzialy = wagi.map((w) => round2((w / razem) * 100));
  const i = indeksNajwiekszej(wagi);
  udzialy[i] = round2(udzialy[i] + 100 - suma(udzialy));
  return udzialy;
}

export function podzielWgUdzialow(doPodzialu: number, udzialy: number[], maksima: number[]): number[] {
  if (doPodzialu <= 0) return udzialy.map(() => 0);
  const czesci = udzialy.map((u, i) => Math.min(round2((doPodzialu * u) / 100), maksima[i]));
  let reszta = round2(doPodzialu - suma(czesci));
  const kolejnosc = udzialy.map((_, i) => i).sort((a, b) => udzialy[b] - udzialy[a]);
  for (const i of kolejnosc) {
    if (reszta === 0) break;
    const zmiana = reszta > 0 ? Math.min(reszta, round2(maksima[i] - czesci[i])) : Math.max(reszta, -czesci[i]);
    czesci[i] = round2(czesci[i] + zmiana);
    reszta = round2(reszta - zmiana);
  }
  return czesci;
}

export function kwotaOpp(nalezny: number): number {
  return Math.floor((nalezny * 15) / 100) / 10;
}

export function wejscieZKsiegi(r: RozliczenieRoku, settings: Pick<TaxpayerSettings, 'stawkaRyczaltu'>): WejsciePit28 {
  const zPozycji = r.ryczaltSplit.map((p) => ({
    stawka: p.stawka > 0 ? p.stawka : settings.stawkaRyczaltu,
    przychod: p.przychod,
  }));
  return {
    rok: r.rok,
    przychody: zPozycji.length > 0 ? zPozycji : [{ stawka: settings.stawkaRyczaltu, przychod: r.przychod }],
    spoleczne: suma(r.miesiace.map((m) => m.odliczone.spoleczne)),
    zdrowotna: suma(r.miesiace.map((m) => m.odliczone.zdrowotna)),
    okresy: r.miesiace.filter((m) => m.koniecOkresuPit).map((m) => ({ miesiac: Number(m.miesiac.slice(5, 7)), kwota: m.pit })),
    kwartalnie: r.kwartalnyPit,
    wplacone: r.pitZaliczki,
  };
}

function policzPitO(we: WejsciePit28, przychod: number, uwagi: string[], bledy: string[]): ZalacznikPitO | undefined {
  const pola: Pola = {};
  const ustaw = (nr: number, v: number): void => {
    if (v > 0) pola[`P_${nr}`] = v;
  };
  const zLimitem = (nazwa: string, v: number | undefined, limit: number): number => {
    const x = kwota(v);
    if (x <= limit) return x;
    uwagi.push(`${nazwa}: wpisano ${zl(x)}, a limit to ${zl(limit)}. Zeznanie bierze kwotę limitu.`);
    return limit;
  };

  const darowizny = (we.darowizny ?? []).filter((d) => kwota(d.kwota) > 0);
  for (const d of darowizny) {
    if (!d.nazwa.trim() || !d.identyfikator.trim() || !/^[A-Z]{2}$/.test(d.kraj))
      bledy.push('Darowizny: podaj nazwę, numer KRS lub NIP i kraj każdego obdarowanego.');
  }
  const limitDarowizn = round2(przychod * PIT28_LIMITY.darowiznyUdzial);
  const pelne = suma(darowizny.filter((d) => CELE_DAROWIZN[d.cel].limitowana).map((d) => kwota(d.kwota)));
  if (pelne > limitDarowizn)
    uwagi.push(`Darowizny: przekazano ${zl(pelne)}, a limit to 6% przychodu, czyli ${zl(limitDarowizn)}.`);
  let wolnyLimit = limitDarowizn;
  for (const [cel, { pole, limitowana }] of Object.entries(CELE_DAROWIZN)) {
    const razem = suma(darowizny.filter((d) => d.cel === cel).map((d) => kwota(d.kwota)));
    const odliczane = limitowana ? Math.min(razem, wolnyLimit) : razem;
    if (limitowana) wolnyLimit = round2(wolnyLimit - odliczane);
    ustaw(pole, odliczane);
  }

  ustaw(23, kwota(we.rehabilitacja));
  ustaw(25, kwota(we.zwrotSwiadczen));
  ustaw(27, zLimitem('Ulga internetowa', we.internet, PIT28_LIMITY.internet));
  ustaw(29, zLimitem('Ulga termomodernizacyjna', we.termo, PIT28_LIMITY.termo));
  ustaw(31, zLimitem('IKZE', we.ikze, PIT28_LIMITY.ikze));
  ustaw(33, zLimitem('Składki związkowe', we.zwiazki, PIT28_LIMITY.zwiazki));
  ustaw(35, kwota(we.zabytki));
  const inne = kwota(we.inneUlgi?.kwota);
  if (inne > 0) {
    if (we.inneUlgi?.nazwa.trim()) pola.P_39 = we.inneUlgi.nazwa.trim();
    else bledy.push('Inne ulgi: wpisz nazwę ulgi.');
    pola.P_40 = inne;
  }

  const razem = suma(Object.values(pola).filter((v): v is number => typeof v === 'number'));
  if (razem > 0) pola.P_42 = razem;

  const dzieci = we.zwolnienie?.rodzaj === 'rodzina' && kwota(we.zwolnienie.kwota) > 0
    ? (we.zwolnienie.dzieci ?? []).map((d) => d.replace(/\D/g, '')).filter(Boolean)
    : [];
  if (razem === 0 && dzieci.length === 0) return undefined;
  pola.P_57 = 0;
  return {
    pola,
    dzieci,
    darowizny: darowizny.map((d) => ({
      nazwa: d.nazwa.trim(), identyfikator: d.identyfikator.replace(/[\s-]/g, ''), kraj: d.kraj, kwota: kwota(d.kwota),
    })),
  };
}

export function policzPit28(we: WejsciePit28): WynikPit28 {
  const pola: Pola = {};
  const pozycje: Pozycja[] = [];
  const bledy: string[] = [];
  const uwagi: string[] = [];
  const ustaw = (nr: number, v: number): void => {
    pola[`P_${nr}`] = v;
  };
  const pokaz = (sekcja: Sekcja, nr: number, nazwa: string, v: number, skad: string): void => {
    ustaw(nr, v);
    pozycje.push({ sekcja, pole: `P_${nr}`, nazwa, kwota: v, skad });
  };

  const wlasne = KOLUMNY.map(() => 0);
  for (const p of we.przychody) {
    if (round2(p.przychod) === 0) continue;
    const i = KOLUMNY.findIndex((k) => k.wlasna !== undefined && Math.abs(k.stawka - p.stawka) < 1e-9);
    if (i < 0) bledy.push(`Stawka ${round2(p.stawka * 100)}% nie występuje w PIT-28. Popraw stawkę na fakturach.`);
    else wlasne[i] = round2(wlasne[i] + p.przychod);
  }
  if (wlasne.some((x) => x < 0)) bledy.push('Korekty przewyższają przychód przy jednej ze stawek. Rozlicz ten rok w e-Urzędzie Skarbowym.');
  for (let i = 0; i < wlasne.length; i++) wlasne[i] = Math.max(0, wlasne[i]);

  const zwolnione = kwota(we.zwolnienie?.kwota);
  if (we.zwolnienie && zwolnione > 0) {
    const z = ZWOLNIENIA[we.zwolnienie.rodzaj];
    const uzyte = wlasne.map((x, i) => ({ x, i })).filter((p) => p.x > 0);
    if (uzyte.length !== 1) {
      bledy.push('Zwolnienie przy kilku stawkach ryczałtu: Frank nie wie, od której stawki odjąć zwolniony przychód. Rozlicz je w e-Urzędzie Skarbowym.');
    } else {
      const maks = Math.min(PIT28_LIMITY.zwolnienie, uzyte[0].x);
      const v = Math.min(zwolnione, maks);
      if (zwolnione > maks) uwagi.push(`${z.nazwa}: przyjęto ${zl(v)}, bo tyle wynosi limit albo cały przychód.`);
      wlasne[uzyte[0].i] = round2(wlasne[uzyte[0].i] - v);
      ustaw(z.pole, 1);
      pokaz('przychody', z.pole + 1, `${z.nazwa} (przychód zwolniony)`, v, 'Wpisane przez Ciebie; odjęte od przychodu z faktur.');
    }
    if (we.zwolnienie.rodzaj === 'rodzina' && (we.zwolnienie.dzieci ?? []).filter((d) => d.replace(/\D/g, '')).length < 4)
      bledy.push('Ulga dla rodzin 4+: podaj numery PESEL co najmniej czworga dzieci.');
  }

  const najem85 = kwota(we.najem85);
  const najem125 = kwota(we.najem125);
  const produkty = kwota(we.produkty);
  const przychody = KOLUMNY.map((k, i) =>
    k.najem ? (k.stawka === 0.085 ? najem85 : najem125) : k.razem === 51 ? produkty : wlasne[i]);
  const firmowe = KOLUMNY.map((k, i) => (k.wlasna === undefined ? 0 : wlasne[i]));
  const sumaFirmowa = suma(firmowe);
  const przychod = suma(przychody);

  if (sumaFirmowa > 0 || (najem85 + najem125 + produkty === 0)) {
    KOLUMNY.forEach((k, i) => {
      if (k.wlasna !== undefined && firmowe[i] > 0)
        pokaz('przychody', k.wlasna, `Działalność, stawka ${k.opis}`, firmowe[i], 'Suma netto faktur z roku (bez roboczych i proform), wg daty sprzedaży.');
    });
    pokaz('przychody', 35, 'Działalność razem', sumaFirmowa, 'Suma stawek powyżej.');
  }
  if (najem85 + najem125 > 0) {
    if (najem125 > 0 && najem85 < PIT28_LIMITY.najemProg)
      uwagi.push('Najem: stawka 12,5% dotyczy nadwyżki ponad 100 000 zł. Sprawdź podział kwot.');
    if (najem85 > 0) ustaw(46, najem85);
    if (najem125 > 0) ustaw(47, najem125);
    pokaz('przychody', 48, 'Najem prywatny razem', round2(najem85 + najem125), 'Wpisane przez Ciebie.');
  }
  if (produkty > 0) {
    ustaw(49, produkty);
    pokaz('przychody', 50, 'Sprzedaż przetworzonych produktów (2%)', produkty, 'Wpisane przez Ciebie.');
  }
  KOLUMNY.forEach((k, i) => {
    if (przychody[i] > 0) ustaw(k.razem, przychody[i]);
  });
  pokaz('przychody', 63, 'Przychody ogółem', przychod, 'Działalność + najem + produkty.');
  if (przychod <= 0) uwagi.push('Brak przychodów podlegających ryczałtowi w tym roku.');

  const udzialy = udzialyProcentowe(przychody);
  KOLUMNY.forEach((k, i) => {
    if (przychody[i] > 0) ustaw(k.udzial, udzialy[i]);
  });

  const pitO = policzPitO(we, przychod, uwagi, bledy);
  const ulgi = typeof pitO?.pola.P_42 === 'number' ? pitO.pola.P_42 : 0;
  const spoleczne = Math.min(kwota(we.spoleczne), przychod);
  const strata = Math.min(kwota(we.strata), round2(przychod - spoleczne));
  if (spoleczne < kwota(we.spoleczne)) uwagi.push('Składki społeczne są wyższe niż przychód — odliczenie ograniczone do przychodu.');
  if (strata < kwota(we.strata)) uwagi.push('Strata z lat ubiegłych ograniczona do przychodu po składkach.');
  if (ulgi > round2(przychod - spoleczne - strata))
    bledy.push(`Ulgi z PIT/O (${zl(ulgi)}) są wyższe niż przychód po składkach i stratach. Zmniejsz ich kwoty.`);
  if (strata > 0) pokaz('odliczenia', 97, 'Straty z lat ubiegłych', strata, 'Wpisane przez Ciebie.');
  if (spoleczne > 0)
    pokaz('odliczenia', 98, 'Składki społeczne', spoleczne, 'Składki zapłacone w tym roku (za grudzień poprzedniego roku do listopada), art. 11 ust. 1.');
  if (ulgi > 0) pokaz('odliczenia', 99, 'Ulgi z PIT/O', ulgi, 'Suma ulg i darowizn wpisanych przez Ciebie (PIT/O poz. 42).');
  const poE1 = Math.max(0, round2(przychod - strata - spoleczne - ulgi));
  ustaw(100, poE1);
  const zE1 = round2(przychod - poE1);
  if (zE1 > 0) ustaw(104, zE1);

  const zdrowotna = round2(kwota(we.zdrowotna) * 0.5);
  const terminal = kwota(we.terminal);
  if (zdrowotna > 0)
    pokaz('odliczenia', 105, '50% składki zdrowotnej', zdrowotna, `Połowa z ${zl(kwota(we.zdrowotna))} zapłaconych w tym roku, art. 11 ust. 1a.`);
  if (terminal > 0) pokaz('odliczenia', 106, 'Terminal płatniczy', terminal, 'Wpisane przez Ciebie.');
  const zE4 = round2(zdrowotna + terminal);
  if (zE4 > 0) ustaw(107, zE4);

  const f1 = podzielWgUdzialow(zE1, udzialy, przychody);
  const f2 = podzielWgUdzialow(zE4, udzialyProcentowe(firmowe), firmowe.map((x, i) => (x > 0 ? round2(x - f1[i]) : 0)));
  if (suma(f2) < zE4) uwagi.push('Składka zdrowotna i terminal odliczone tylko do wysokości przychodu z działalności.');
  const po = przychody.map((x, i) => round2(x - f1[i] - f2[i]));
  KOLUMNY.forEach((k, i) => {
    if (f1[i] > 0) ustaw(k.odliczenie, f1[i]);
    if (f2[i] > 0 && k.zdrowotna !== undefined) ustaw(k.zdrowotna, f2[i]);
    if (przychody[i] > 0) ustaw(k.poOdliczeniach, po[i]);
  });
  const odliczenia = round2(suma(f1) + suma(f2));
  pokaz('podstawa', 144, 'Przychód po odliczeniach', suma(po), `Przychody ogółem minus odliczenia (${zl(odliczenia)}), proporcjonalnie do stawek.`);

  const bezNajmu = przychody.map((x, i) => (KOLUMNY[i].najem ? 0 : x));
  const udzialyZmian = udzialyProcentowe(bezNajmu);
  const zwiekszenia = kwota(we.zwiekszenia);
  if ((zwiekszenia > 0 || kwota(we.zmniejszenia) > 0) && suma(bezNajmu) <= 0)
    bledy.push('Złe długi: brak przychodu z działalności, od którego można je rozliczyć.');
  const plus = podzielWgUdzialow(zwiekszenia, udzialyZmian, bezNajmu.map((x) => (x > 0 ? Number.MAX_SAFE_INTEGER : 0)));
  const poPlus = po.map((x, i) => (KOLUMNY[i].najem ? x : round2(x + plus[i])));
  const maksZmniejszen = poPlus.map((x, i) => (KOLUMNY[i].najem ? 0 : x));
  const zmniejszenia = Math.min(kwota(we.zmniejszenia), suma(maksZmniejszen));
  const minus = podzielWgUdzialow(zmniejszenia, udzialyZmian, maksZmniejszen);
  if (zwiekszenia > 0) pokaz('podstawa', 145, 'Złe długi: zwiększenie', zwiekszenia, 'Wpisane przez Ciebie, art. 11 ust. 4 pkt 2 i ust. 8.');
  if (zmniejszenia > 0) pokaz('podstawa', 158, 'Złe długi: zmniejszenie', zmniejszenia, 'Wpisane przez Ciebie, art. 11 ust. 4 pkt 1 i ust. 9.');
  const nierozliczone = round2(kwota(we.zmniejszenia) - zmniejszenia);
  if (nierozliczone > 0) pokaz('podstawa', 171, 'Złe długi na kolejne lata', nierozliczone, 'Część zmniejszenia ponad przychód.');
  const poZmianach = poPlus.map((x, i) => round2(x - minus[i]));
  KOLUMNY.forEach((k, i) => {
    if (k.zmiana === undefined || przychody[i] <= 0) return;
    if (plus[i] > 0) ustaw(ZWIEKSZENIE_OD + k.zmiana, plus[i]);
    if (minus[i] > 0) ustaw(ZMNIEJSZENIE_OD + k.zmiana, minus[i]);
    ustaw(PO_ZMIANACH_OD + k.zmiana, poZmianach[i]);
  });
  if (zwiekszenia > 0) ustaw(157, suma(plus));
  if (zmniejszenia > 0) ustaw(170, suma(minus));

  const ryczalt = KOLUMNY.map((k, i) => {
    if (przychody[i] <= 0) return 0;
    const podstawa = Math.round(poZmianach[i]);
    const podatek = round2(podstawa * k.stawka);
    pokaz('podstawa', k.podstawa, `Podstawa ryczałtu ${k.opis}`, podstawa, 'Przychód po odliczeniach zaokrąglony do pełnych złotych.');
    pokaz('podatek', k.ryczalt, `Ryczałt ${k.opis}`, podatek, `${k.opis} × ${zl(podstawa)}.`);
    return podatek;
  });
  const ryczaltRazem = suma(ryczalt);
  pokaz('podatek', 224, 'Ryczałt razem', ryczaltRazem, 'Suma ryczałtu ze wszystkich stawek.');
  const doliczenia = kwota(we.doliczenia);
  if (doliczenia > 0) pokaz('podatek', 225, 'Doliczenia do ryczałtu', doliczenia, 'Wpisane przez Ciebie.');
  const poDoliczeniach = round2(ryczaltRazem + doliczenia);
  ustaw(228, poDoliczeniach);
  ustaw(230, poDoliczeniach);
  const nalezny = Math.round(poDoliczeniach);
  pokaz('podatek', 232, 'Należny ryczałt', nalezny, 'Zaokrąglony do pełnych złotych.');

  const wplacony = Math.round(kwota(we.wplacone));
  pokaz('rozliczenie', 236, 'Wpłacony ryczałt', wplacony, 'Ryczałt za okresy roku, także za ostatni okres, płatny do 20 stycznia.');
  const doZaplaty = Math.max(0, nalezny - wplacony);
  const nadplata = Math.max(0, wplacony - nalezny);
  if (nadplata > 0) pokaz('rozliczenie', 238, 'Nadpłata', nadplata, 'Wpłacony minus należny.');
  else pokaz('rozliczenie', 237, 'Do zapłaty', doZaplaty, 'Należny minus wpłacony.');

  for (const o of we.okresy) ustaw(238 + o.miesiac, Math.round(kwota(o.kwota)));
  if (kwota(we.zawieszenie) > 0) ustaw(251, kwota(we.zawieszenie));
  if (kwota(we.zbycie) > 0) ustaw(252, kwota(we.zbycie));

  const krs = we.opp?.krs.replace(/\D/g, '') ?? '';
  if (krs) {
    if (krs.length !== 10) bledy.push('1,5% podatku: numer KRS ma 10 cyfr.');
    const opp = kwotaOpp(nalezny);
    if (opp > 0) {
      pola.P_253 = krs;
      pokaz('rozliczenie', 254, 'Dla organizacji pożytku (1,5%)', opp, 'Część należnego podatku, w dół do 10 groszy. Nie zmienia dopłaty.');
      if (we.opp?.cel?.trim()) pola.P_255 = we.opp.cel.trim();
      if (we.opp?.zgoda) ustaw(256, 1);
    }
  }
  if (we.telefon?.trim()) pola.P_257 = we.telefon.trim();
  if (we.email?.trim()) pola.P_258 = we.email.trim();
  if (pitO) ustaw(259, 1);
  if (we.kdr) ustaw(266, 1);
  if (we.kwartalnie) ustaw(267, 1);
  const iban = we.iban?.replace(/\s/g, '').toUpperCase() ?? '';
  if (iban) {
    const pelny = /^\d{26}$/.test(iban) ? `PL${iban}` : iban;
    if (/^PL\d{26}$/.test(pelny) && czyIbanPoprawny(pelny)) pola.P_271_1 = pelny;
    else bledy.push('Rachunek do zwrotu: podaj polski numer konta (26 cyfr).');
  }
  if (we.rodzajKorekty) ustaw(7, we.rodzajKorekty);

  return { rok: we.rok, pola, pitO, pozycje, bledy: [...new Set(bledy)], uwagi, przychod, odliczenia, nalezny, wplacony, doZaplaty, nadplata };
}

export function czyIbanPoprawny(iban: string): boolean {
  const cyfry = (iban.slice(4) + iban.slice(0, 4)).replace(/[A-Z]/g, (c) => String(c.charCodeAt(0) - 55));
  let reszta = 0;
  for (const c of cyfry) reszta = (reszta * 10 + Number(c)) % 97;
  return reszta === 1;
}

export interface PorownanieZKsiega {
  sumaOkresow: number;
  zKsiegi: number;
  roznicaZaokraglen: number;
  roznicaDanych: number;
}

export function porownajZKsiega(ksiega: WejsciePit28, wynik: WynikPit28): PorownanieZKsiega {
  const zKsiegi = policzPit28(ksiega).nalezny;
  const sumaOkresow = suma(ksiega.okresy.map((o) => o.kwota));
  return { sumaOkresow, zKsiegi, roznicaZaokraglen: zKsiegi - sumaOkresow, roznicaDanych: wynik.nalezny - zKsiegi };
}
