import { describe, expect, it } from 'vitest';
import { DEFAULT_SETTINGS } from '../../src-shared/tax/rates2026.js';
import { rozliczenieRoku } from '../../src-shared/tax/rok.js';
import type { SalesInvoice, TaxpayerSettings } from '../../src-shared/tax/types.js';
import {
  brakiAdresu, maWzor, przelewRoczny, punktyKompletnosci, roczneDochodowe, roczneRyczalt, terminyZeznania, zadanieZeznania,
  type DanePitRoczne,
  przychodAutoryzujacy,
} from './pitRoczny.js';

const settings: TaxpayerSettings = {
  ...DEFAULT_SETTINGS, formaOpodatkowania: 'ryczalt', zaliczkaPit: 'kwartalna', stawkaRyczaltu: 0.12, firmaNip: '5260250274',
  wlascicielImie: 'Jan', wlascicielNazwisko: 'Testowy', wlascicielDataUrodzenia: '1990-01-01', kodUrzedu: '1435',
};
const adres = { wojewodztwo: 'mazowieckie', powiat: 'Warszawa', gmina: 'Warszawa', miejscowosc: 'Warszawa', kodPocztowy: '00-001', nrDomu: '1' };
const sales: SalesInvoice[] = Array.from({ length: 12 }, (_, i) => {
  const d = `2026-${String(i + 1).padStart(2, '0')}-15`;
  return {
    id: `f${i}`, numer: `${i + 1}/2026`, kontrahent: { id: 'k', nazwa: 'Klient', nip: '5250000000', adres: '' },
    dataWystawienia: d, dataSprzedazy: d, terminPlatnosci: d, status: 'wystawiona',
    pozycje: [{ nazwa: 'dev', ilosc: 1, cenaNetto: 20000, stawkaVat: 0.23 }],
  };
});
const r = rozliczenieRoku(2026, sales, [], settings, '2027-01-10');

describe('zeznanie roczne: dane z księgi i wpisane', () => {
  it('puste pola biorą kwoty z księgi, wpisane je zastępują', () => {
    const z = roczneRyczalt(r, settings, {});
    expect(z.wynik.pola.P_98).toBe(z.ksiega.spoleczne);
    expect(z.wynik.wplacony).toBe(r.pitZaliczki);
    const w = roczneRyczalt(r, settings, { spoleczne: 0, zdrowotna: 1000, wplacone: 5 });
    expect(w.wynik.pola.P_98).toBeUndefined();
    expect(w.wynik.pola).toMatchObject({ P_105: 500, P_236: 5 });
    expect(w.porownanie.zKsiegi).toBe(z.wynik.nalezny);
    expect(w.porownanie.roznicaDanych).toBeGreaterThan(0);
  });
  it('liniowy: rok ze składek zapłaconych zgadza się z sumą zaliczek', () => {
    const s: TaxpayerSettings = { ...settings, formaOpodatkowania: 'liniowy' };
    const l = rozliczenieRoku(2026, sales, [], s, '2027-01-10');
    expect(Math.abs(roczneDochodowe(l, s, {}).nalezny - l.pitZaliczki)).toBeLessThanOrEqual(3);
  });
});

describe('kompletność', () => {
  const ids = (d: DanePitRoczne, odh: Record<string, boolean>, dzis: string, s = settings, lista = sales) =>
    Object.fromEntries(punktyKompletnosci(r, lista, s, d, odh, dzis).map((p) => [p.id, p.stan]));
  it('wskazuje niedokończony rok, brak wpłat i adresu', () => {
    expect(ids({}, {}, '2026-12-28')).toMatchObject({ rok: 'uwaga', faktury: 'ok', zus: 'uwaga', pit: 'uwaga', osoba: 'ok', adres: 'brak' });
  });
  it('komplet po odhaczeniu wpłat i wpisaniu adresu', () => {
    const odh: Record<string, boolean> = { '2026-04-pit': true, '2026-07-pit': true, '2026-10-pit': true, '2027-01-pit': true };
    for (let m = 1; m <= 12; m++) odh[`2026-${String(m).padStart(2, '0')}-zus`] = true;
    expect(new Set(Object.values(ids({ adres }, odh, '2027-02-20')))).toEqual(new Set(['ok']));
  });
  it('faktura robocza i brak kursu', () => {
    const lista = [...sales.slice(0, 10), { ...sales[10], status: 'robocza' as const }, { ...sales[11], waluta: 'EUR' }];
    expect(ids({}, {}, '2027-01-10', settings, lista)).toMatchObject({ robocze: 'uwaga', kurs: 'brak' });
  });
  it('wypisuje brakujące pola adresu', () => {
    expect(brakiAdresu({ ...adres, kodPocztowy: '00001', gmina: ' ' })).toEqual(['gmina', 'kod pocztowy']);
  });
});

describe('termin, przelew i plik', () => {
  it('termin 15 lutego – 30 kwietnia', () => {
    expect(terminyZeznania(2026)).toEqual({ od: '2027-02-15', do: '2027-04-30' });
  });
  it('przelew dopłaty na mikrorachunek', () => {
    expect(przelewRoczny(2026, 120, settings)).toMatchObject({ kwota: 120, tytul: 'N5260250274 26R PIT-28' });
    expect(przelewRoczny(2026, 0, settings)).toBeNull();
    expect(przelewRoczny(2026, 120, { ...settings, firmaNip: '' })).toBeNull();
  });
  it('plik tylko dla PIT-28 za 2026', () => {
    expect(maWzor(settings, 2026)).toBe(true);
    expect(maWzor(settings, 2027)).toBe(false);
    expect(maWzor({ formaOpodatkowania: 'liniowy' }, 2026)).toBe(false);
  });
  it('korekta ma cel 2 i rodzaj w polu 7', () => {
    const d: DanePitRoczne = { korekta: true, rodzajKorekty: 2, uzasadnienie: ' powód ', adres };
    const z = zadanieZeznania(2026, roczneRyczalt(r, settings, d).wynik, d);
    expect(z).toMatchObject({ celZlozenia: 2, uzasadnienie: 'powód', pola: { P_7: 2 } });
    expect(zadanieZeznania(2026, roczneRyczalt(r, settings, {}).wynik, {}).celZlozenia).toBe(1);
  });
});

describe('dane autoryzujące', () => {
  it('podpowiada przychód tylko z właściwego roku', () => {
    expect(przychodAutoryzujacy({ autoryzacjaPrzychod: 100, autoryzacjaPrzychodRok: 2025 }, 2025)).toBe(100);
    expect(przychodAutoryzujacy({ autoryzacjaPrzychod: 0, autoryzacjaPrzychodRok: 2025 }, 2025)).toBe(0);
    expect(przychodAutoryzujacy({ autoryzacjaPrzychod: 100, autoryzacjaPrzychodRok: 2024 }, 2025)).toBeNull();
    expect(przychodAutoryzujacy({}, 2025)).toBeNull();
  });
});
