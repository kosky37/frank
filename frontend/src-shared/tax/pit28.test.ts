import { describe, expect, it } from 'vitest';
import przyklady from './pit28-przyklady.json';
import {
  czyIbanPoprawny, kwotaOpp, podzielWgUdzialow, policzPit28, porownajZKsiega, udzialyProcentowe, wejscieZKsiegi,
  type WejsciePit28,
} from './pit28.js';
import { DEFAULT_SETTINGS } from './rates2026.js';
import { rozliczenieRoku } from './rok.js';
import { round2 } from './vat.js';
import type { SalesInvoice, TaxpayerSettings } from './types.js';

function fv(miesiac: number, netto: number, stawkaRyczaltu = 0.12): SalesInvoice {
  const m = String(miesiac).padStart(2, '0');
  return {
    id: `fv-${m}-${stawkaRyczaltu}`,
    numer: `1/${m}/2026`,
    kontrahent: { id: 'k', nazwa: 'Klient', nip: '5250000000', adres: 'Warszawa' },
    dataWystawienia: `2026-${m}-28`,
    dataSprzedazy: `2026-${m}-28`,
    terminPlatnosci: `2026-${m}-28`,
    pozycje: [{ nazwa: 'dev', ilosc: 1, cenaNetto: netto, stawkaVat: 0.23, stawkaRyczaltu }],
    status: 'wystawiona',
  };
}

const ustawienia: TaxpayerSettings = {
  ...DEFAULT_SETTINGS,
  formaOpodatkowania: 'ryczalt',
  zaliczkaPit: 'kwartalna',
  okresVat: 'kwartalny',
  zusSpoleczneMies: 1649.82,
  zusZdrowotnaMies: 830.58,
  wakacjeSkladkoweMiesiac: '2026-07',
  dataRozpoczeciaDzialalnosci: '2019-03-01',
  zdrowotnaDoplataRoczna: 600,
  zdrowotnaDoplataRok: 2025,
};
const netto = [18000, 22000, 25002.83, 24000, 23000, 24500, 20500, 23000, 25510, 24000, 22000, 21000];
const sprzedaz = netto.map((n, i) => fv(i + 1, n));
const ksiega = rozliczenieRoku(2026, sprzedaz, [], ustawienia, '2027-01-10');
const wejscie = wejscieZKsiegi(ksiega, ustawienia);

function liczba(w: { pola: Record<string, number | string> }, pole: string): number {
  return Number(w.pola[pole] ?? 0);
}

describe('PIT-28 za pełny rok z księgi', () => {
  const w = policzPit28(wejscie);

  it('kwartały: 7 116 / 7 801 / 7 736', () => {
    expect(wejscie.okresy.map((o) => o.miesiac)).toEqual([3, 6, 9, 12]);
    expect(wejscie.okresy.slice(0, 3).map((o) => o.kwota)).toEqual([7116, 7801, 7736]);
  });
  it('odlicza składki zapłacone w roku, a nie naliczone za rok', () => {
    const zaplacone = round2(1518.98 + 1649.82 * 10);
    expect(wejscie.spoleczne).toBe(zaplacone);
    expect(wejscie.spoleczne).not.toBe(ksiega.zusSpoleczne);
    expect(w.pola.P_98).toBe(zaplacone);
    const zdrowotna = round2(769.43 + 498.35 * 2 + 830.58 * 9 + 600);
    expect(wejscie.zdrowotna).toBe(zdrowotna);
    expect(w.pola.P_105).toBe(round2(zdrowotna / 2));
  });
  it('liczy pole po polu', () => {
    const przychod = round2(netto.reduce((a, n) => a + n, 0));
    expect(w.pola).toMatchObject({ P_30: przychod, P_35: przychod, P_57: przychod, P_63: przychod, P_81: 100, P_267: 1 });
    const po = round2(przychod - liczba(w, 'P_98') - liczba(w, 'P_105'));
    expect(w.pola.P_144).toBe(po);
    expect(w.pola.P_202).toBe(Math.round(po));
    expect(w.pola.P_217).toBe(round2(Math.round(po) * 0.12));
    expect(w.pola.P_232).toBe(Math.round(round2(Math.round(po) * 0.12)));
    expect(w.bledy).toEqual([]);
  });
  it('zgadza się z sumą okresów z księgi z dokładnością do zaokrągleń', () => {
    const p = porownajZKsiega(wejscie, w);
    expect(p.sumaOkresow).toBe(ksiega.pitZaliczki);
    expect(Math.abs(p.roznicaZaokraglen)).toBeLessThanOrEqual(2);
    expect(p.roznicaDanych).toBe(0);
    expect(w.doZaplaty - w.nadplata).toBe(w.nalezny - ksiega.pitZaliczki);
  });
  it('wpisuje ryczałt za kwartały w pola Q', () => {
    expect([w.pola.P_241, w.pola.P_244, w.pola.P_247, w.pola.P_250]).toEqual(wejscie.okresy.map((o) => o.kwota));
    expect(w.pola.P_239).toBeUndefined();
  });
  it('zaliczki miesięczne też zgadzają się z rokiem', () => {
    const s: TaxpayerSettings = { ...ustawienia, zaliczkaPit: 'miesieczna' };
    const r = rozliczenieRoku(2026, sprzedaz, [], s, '2027-01-10');
    const we = wejscieZKsiegi(r, s);
    const m = policzPit28(we);
    expect(we.okresy).toHaveLength(12);
    expect(Math.abs(porownajZKsiega(we, m).roznicaZaokraglen)).toBeLessThanOrEqual(6);
    expect(m.pola.P_267).toBeUndefined();
    expect(m.pola.P_239).toBe(r.miesiace[0].pit);
  });
  it('kilka stawek: suma okresów i rok różnią się tylko o zaokrąglenia, gdy proporcje są stałe', () => {
    const mieszane = Array.from({ length: 12 }, (_, i) => [fv(i + 1, 12000), fv(i + 1, 6000, 0.085)]).flat();
    const r = rozliczenieRoku(2026, mieszane, [], ustawienia, '2027-01-10');
    const we = wejscieZKsiegi(r, ustawienia);
    const m = policzPit28(we);
    expect(m.pola.P_79).toBe(33.33);
    expect(m.pola.P_81).toBe(66.67);
    expect(round2(liczba(m, 'P_112') + liczba(m, 'P_114'))).toBe(liczba(m, 'P_104'));
    expect(round2(liczba(m, 'P_123') + liczba(m, 'P_125'))).toBe(liczba(m, 'P_107'));
    expect(Math.abs(porownajZKsiega(we, m).roznicaZaokraglen)).toBeLessThanOrEqual(3);
  });
});

describe('PIT-28: dane spoza Franka', () => {
  const baza: WejsciePit28 = {
    rok: 2026, przychody: [{ stawka: 0.12, przychod: 100000 }], spoleczne: 0, zdrowotna: 0, okresy: [], kwartalnie: true, wplacone: 0,
  };

  it('zdrowotna nie obniża przychodu z najmu', () => {
    const w = policzPit28({ ...baza, przychody: [{ stawka: 0.12, przychod: 50000 }], najem85: 50000, spoleczne: 10000, zdrowotna: 8000 });
    expect(w.pola).toMatchObject({ P_111: 5000, P_114: 5000, P_125: 4000, P_134: 45000, P_137: 41000 });
    expect(w.pola.P_123).toBeUndefined();
    expect(w.pola).toMatchObject({ P_199: 45000, P_202: 41000, P_214: 3825, P_217: 4920, P_232: 8745 });
  });
  it('darowizny do 6% przychodu, a w części D pełna wartość', () => {
    const w = policzPit28({ ...baza, darowizny: [
      { cel: 'opp', nazwa: 'Fundacja', identyfikator: '0000123456', kraj: 'PL', kwota: 5000 },
      { cel: 'kult', nazwa: 'Parafia', identyfikator: '5250000000', kraj: 'PL', kwota: 3000 },
      { cel: 'koscielna', nazwa: 'Parafia', identyfikator: '5250000000', kraj: 'PL', kwota: 2000 },
    ] });
    expect(w.pitO?.pola).toMatchObject({ P_11: 5000, P_13: 1000, P_21: 2000, P_42: 8000, P_57: 0 });
    expect(w.pitO?.darowizny.map((d) => d.kwota)).toEqual([5000, 3000, 2000]);
    expect(w.pola).toMatchObject({ P_99: 8000, P_259: 1, P_144: 92000 });
    expect(w.uwagi.join(' ')).toContain('6%');
  });
  it('limity ulg z PIT/O', () => {
    const w = policzPit28({ ...baza, internet: 900, ikze: 20000, zwiazki: 1000 });
    expect(w.pitO?.pola).toMatchObject({ P_27: 760, P_31: 16956, P_33: 840 });
    expect(w.uwagi).toHaveLength(3);
  });
  it('ulga na powrót zmniejsza opodatkowany przychód do limitu', () => {
    const w = policzPit28({ ...baza, zwolnienie: { rodzaj: 'powrot', kwota: 90000 } });
    expect(w.pola).toMatchObject({ P_20: 1, P_21: 85528, P_30: 14472, P_63: 14472 });
  });
  it('ulga 4+ wymaga czworga dzieci', () => {
    const w = policzPit28({ ...baza, zwolnienie: { rodzaj: 'rodzina', kwota: 1000, dzieci: ['1'] } });
    expect(w.bledy.join(' ')).toContain('czworga');
  });
  it('złe długi zwiększają i zmniejszają podstawę, nadwyżka przechodzi dalej', () => {
    const plus = policzPit28({ ...baza, zwiekszenia: 1000 });
    expect(plus.pola).toMatchObject({ P_145: 1000, P_151: 1000, P_157: 1000, P_177: 101000, P_202: 101000 });
    const minus = policzPit28({ ...baza, zmniejszenia: 120000 });
    expect(minus.pola).toMatchObject({ P_158: 100000, P_164: 100000, P_170: 100000, P_171: 20000, P_202: 0, P_232: 0 });
  });
  it('nadpłata i dopłata wykluczają się', () => {
    const nadplata = policzPit28({ ...baza, wplacone: 12500 });
    expect(nadplata.pola.P_238).toBe(500);
    expect(nadplata.pola.P_237).toBeUndefined();
    const rowno = policzPit28({ ...baza, wplacone: 12000 });
    expect(rowno.pola.P_237).toBe(0);
    expect(rowno.pola.P_238).toBeUndefined();
  });
  it('nieznana stawka i zbyt duże ulgi blokują plik', () => {
    expect(policzPit28({ ...baza, przychody: [{ stawka: 0.2, przychod: 1 }] }).bledy).toHaveLength(1);
    expect(policzPit28({ ...baza, spoleczne: 99999, rehabilitacja: 100 }).bledy).toHaveLength(1);
  });
  it('1,5% dla OPP w dół do 10 groszy', () => {
    expect(kwotaOpp(29387)).toBe(440.8);
    expect(kwotaOpp(0)).toBe(0);
    expect(policzPit28({ ...baza, opp: { krs: '0000123456', zgoda: true } }).pola).toMatchObject({ P_253: '0000123456', P_254: 180, P_256: 1 });
  });
  it('kontroluje rachunek do zwrotu', () => {
    expect(czyIbanPoprawny('PL61109010140000071219812874')).toBe(true);
    expect(policzPit28({ ...baza, iban: '61 1090 1014 0000 0712 1981 2874' }).pola.P_271_1).toBe('PL61109010140000071219812874');
    expect(policzPit28({ ...baza, iban: '61 1090 1014 0000 0712 1981 2875' }).bledy).toHaveLength(1);
  });
});

describe('podział odliczeń', () => {
  it('udziały sumują się do 100, a części do całości', () => {
    const u = udzialyProcentowe([1, 1, 1]);
    expect(round2(u.reduce((a, x) => a + x, 0))).toBe(100);
    const c = podzielWgUdzialow(100.01, u, [1000, 1000, 1000]);
    expect(round2(c.reduce((a, x) => a + x, 0))).toBe(100.01);
  });
  it('nie przekracza przychodu przy stawce', () => {
    expect(podzielWgUdzialow(100, [90, 10], [50, 60])).toEqual([50, 50]);
  });
});

describe('przykłady wspólne z testami XSD w C#', () => {
  for (const p of przyklady as unknown as { nazwa: string; wejscie: WejsciePit28; pola: object; pitO: unknown }[]) {
    it(p.nazwa, () => {
      const w = policzPit28(p.wejscie);
      expect(w.bledy).toEqual([]);
      expect(w.pola).toEqual(p.pola);
      expect(w.pitO ?? null).toEqual(p.pitO);
    });
  }
  it('pierwszy przykład to pełny rok z księgi', () => {
    expect((przyklady as unknown as { wejscie: WejsciePit28 }[])[0].wejscie).toEqual(wejscie);
  });
});
