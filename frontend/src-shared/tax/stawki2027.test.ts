import { describe, expect, it } from 'vitest';
import parzystosc from './parzystosc.json';
import { aggregateMonth, pitRoczny, pitZaliczkaMiesieczna } from './pit.js';
import { DEFAULT_SETTINGS, RATES_2026, RATES_2027, stawkaZRoku, stawkiNaRok } from './rates2026.js';
import { rozliczenieRoku } from './rok.js';
import type { SalesInvoice, TaxpayerSettings } from './types.js';
import { nieogloszoneDla, pelnyZusNaRok, rozliczenieZdrowotnejRyczalt, skladkiSchematu, zdrowotnaMin, zusKodTytulu, zusMiesieczny } from './zus.js';

const uzytkownik: TaxpayerSettings = {
  ...DEFAULT_SETTINGS,
  formaOpodatkowania: 'ryczalt',
  stawkaRyczaltu: 0.12,
  zaliczkaPit: 'kwartalna',
  okresVat: 'kwartalny',
  zusSpoleczneMies: 1649.82,
  zusZdrowotnaMies: 830.58,
  dataRozpoczeciaDzialalnosci: '2019-03-01',
};

function fv(miesiac: string, netto: number): SalesInvoice {
  return {
    id: miesiac,
    numer: miesiac,
    kontrahent: { id: 'k', nazwa: 'Klient', nip: '5250000000', adres: 'Warszawa' },
    dataWystawienia: `${miesiac}-28`,
    dataSprzedazy: `${miesiac}-28`,
    terminPlatnosci: `${miesiac}-28`,
    pozycje: [{ nazwa: 'dev', ilosc: 1, cenaNetto: netto, stawkaVat: 0.23, stawkaRyczaltu: 0.12 }],
    status: 'wystawiona',
  };
}

describe('parzystość z Frank.Api (parzystosc.json)', () => {
  it.each(parzystosc.stawki)('tabela stawek $rok', (o) => {
    const s = stawkiNaRok(o.rok);
    expect({
      rok: s.rok,
      zusDuzySpoleczne: s.zusDuzySpoleczne,
      zusDuzyFP: s.zusDuzyFP,
      zusZdrowotnaMin: s.zusZdrowotnaMinLiniowy,
      zusZdrowotnaMinStyczen: s.zusZdrowotnaMinStyczen,
      liniowyZdrowotnaLimit: s.liniowyZdrowotnaLimitRoczny,
      ryczaltZdrowotnaTiers: s.ryczaltZdrowotnaTiers,
      vatLimitZwolnienia: s.vatLimitZwolnienia,
      placaMinimalna: s.placaMinimalna,
      przecietnePrognozowane: s.przecietnePrognozowane,
      preferencyjnaBaza: s.preferencyjnaBaza,
      zusPreferencyjnySpoleczne: s.zusPreferencyjnySpoleczne,
      ryczaltLimitWejscia: s.ryczaltLimitWejscia,
      nieogloszone: s.nieogloszone.map(({ klucz, zRoku }) => ({ klucz, zRoku })),
    }).toEqual(o);
  });

  it.each(parzystosc.zus)('ZUS $forma $schemat $miesiac od $spoleczne', (p) => {
    const s = {
      ...DEFAULT_SETTINGS,
      formaOpodatkowania: p.forma as TaxpayerSettings['formaOpodatkowania'],
      zusSchemat: p.schemat as TaxpayerSettings['zusSchemat'],
      zusSpoleczneMies: p.spoleczne,
      zusFPMies: p.fp,
      zusZdrowotnaMies: p.zdrowotna,
    };
    const z = zusMiesieczny(s, p.dochod ?? undefined, undefined, p.miesiac, p.przychodPoSpolecznych ?? undefined);
    expect({ spoleczne: z.spoleczne, zdrowotna: z.zdrowotna, fp: z.fp, razem: z.razem }).toEqual(p.oczekiwane);
    expect(aggregateMonth(p.miesiac, [], [], s).zusSpoleczne).toBe(p.oczekiwane.spoleczne);
  });

  it.each(parzystosc.rokZdrowotnej)('zdrowotna w roku: $nazwa', (p) => {
    const s: TaxpayerSettings = {
      ...uzytkownik,
      formaOpodatkowania: p.forma as TaxpayerSettings['formaOpodatkowania'],
      zusSpoleczneMies: p.spoleczne,
      ...(p.forma === 'liniowy' ? { zusZdrowotnaMies: RATES_2026.zusZdrowotnaMinLiniowy } : {}),
      dataRozpoczeciaDzialalnosci: `${p.start.slice(0, 7)}-01`,
      wakacjeSkladkoweMiesiac: p.wakacje ?? undefined,
    };
    const sales = Object.entries(p.przychody as Record<string, number>).map(([m, netto]) => fv(m, netto));
    const r = rozliczenieRoku(2026, sales, [], s, '2026-12-31');
    expect(r.miesiace.map((m) => ({ miesiac: m.miesiac, zdrowotna: m.zus.zdrowotna })))
      .toEqual(p.oczekiwane.map(({ miesiac, zdrowotna }) => ({ miesiac, zdrowotna })));
  });

  it.each(parzystosc.pitLiniowy)('PIT-36L z limitem zdrowotnej $rok', (p) => {
    const r = pitRoczny({
      rok: p.rok,
      przychod: p.przychod,
      koszty: p.koszty,
      zusSpoleczneRok: p.spoleczne,
      zusZdrowotnaRok: p.zdrowotna,
      settings: { ...DEFAULT_SETTINGS, formaOpodatkowania: 'liniowy' },
    });
    expect([r.podstawa, r.podatek]).toEqual([p.podstawa, p.podatek]);
  });
});

describe('stawki 2025 i schematy', () => {
  it('styczeń 2025 według minimalnej 4 242 zł, społeczne bez Funduszu Pracy', () => {
    expect(zdrowotnaMin('2025-01', 314.96)).toBe(381.78);
    expect(zdrowotnaMin('2025-02', 314.96)).toBe(314.96);
    expect(skladkiSchematu('duzy', 0, 2025)).toMatchObject({ spoleczne: 1646.47, fp: 127.49 });
    expect(skladkiSchematu('preferencyjny', 0, 2025).spoleczne).toBe(442.9);
  });

  it('dopłata zdrowotnej za 2025 z progu rocznego', () => {
    const zaplacone = 3 * 769.43 + 2 * 461.66;
    expect(rozliczenieZdrowotnejRyczalt(110000, 7500, zaplacone, 2025, 5)).toEqual({
      miesieczna: 769.43, naleznaRok: 3847.13, roznica: 615.52,
    });
  });

  it('rok bez dokumentów bierze próg z Ustawień, rok przed pierwszą fakturą najniższy próg', () => {
    const sales = [fv('2026-01', 20000)];
    const grudzien = (rok: number) => rozliczenieRoku(rok, sales, [], uzytkownik, `${rok}-12-31`).miesiace[11].zus.zdrowotna;
    expect(grudzien(2025)).toBe(769.43);
    expect(grudzien(2027)).toBe(498.35);
  });

  it('kod tytułu pełnego ZUS to 05 10', () => {
    expect(zusKodTytulu('duzy')).toBe('05 10');
  });

  it('ulga na start na ryczałcie liczy zdrowotną z progu przychodu', () => {
    const z = zusMiesieczny({ ...uzytkownik, zusSchemat: 'start' }, undefined, undefined, '2026-05', 100000);
    expect([z.spoleczne, z.zdrowotna, z.fp]).toEqual([0, 830.58, 0]);
  });
});

describe('stawki 2027', () => {
  it('styczeń po minimalnej z poprzedniego roku składkowego, od lutego 9% z 4 950 zł', () => {
    expect(zdrowotnaMin('2027-01', 432.54)).toBe(432.54);
    expect(zdrowotnaMin('2027-02', 432.54)).toBe(445.5);
    expect(zdrowotnaMin('2026-12', 445.5)).toBe(432.54);
    expect(zdrowotnaMin('2028-01', 445.5)).toBe(445.5);
  });

  it('kwota wpisana ręcznie nie jest przeliczana', () => {
    const s: TaxpayerSettings = { ...uzytkownik, zusSchemat: 'maly_plus', zusSpoleczneMies: 900, zusFPMies: 0 };
    const z = zusMiesieczny(s, undefined, undefined, '2027-03', 100000);
    expect([z.spoleczne, z.fp]).toEqual([900, 0]);
  });

  it('progi ryczałtu i stopa FP oznaczone jako wartości z 2026', () => {
    expect(RATES_2027.ryczaltZdrowotnaTiers).toEqual(RATES_2026.ryczaltZdrowotnaTiers);
    expect(stawkaZRoku(RATES_2027, 'ryczaltZdrowotnaTiers')).toBe(2026);
    expect(stawkaZRoku(RATES_2027, 'zusDuzySpoleczne')).toBeNull();
    expect(nieogloszoneDla(uzytkownik, 2027).map((n) => n.klucz)).toEqual(['ryczaltZdrowotnaTiers', 'zusDuzyFP']);
    expect(nieogloszoneDla({ ...uzytkownik, formaOpodatkowania: 'liniowy', zusFPMies: 0 }, 2027)).toEqual([]);
    expect(nieogloszoneDla(uzytkownik, 2026)).toEqual([]);
    expect(nieogloszoneDla(uzytkownik, 2028)).toHaveLength(1);
  });

  it('przycisk pełnego ZUS zachowuje brak chorobowego i próg ryczałtu', () => {
    expect(pelnyZusNaRok(uzytkownik, RATES_2027)).toEqual({
      zusSchemat: 'duzy', zusSpoleczneMies: 1757.17, zusFPMies: 147.49, zusZdrowotnaMies: 830.58,
    });
    expect(pelnyZusNaRok(DEFAULT_SETTINGS, RATES_2027)).toEqual({
      zusSchemat: 'duzy', zusSpoleczneMies: 1904.66, zusFPMies: 147.49, zusZdrowotnaMies: 445.5,
    });
  });

  it('schematy liczone od podstaw 2027', () => {
    expect(skladkiSchematu('preferencyjny', 0, 2027)).toMatchObject({ spoleczne: 469.85, fp: 0, podstawa: 1485 });
    expect(skladkiSchematu('duzy', 0, 2027)).toMatchObject({ spoleczne: 1904.66, fp: 147.49, podstawa: 6019.8 });
    expect(skladkiSchematu('maly_plus', 100000, 2027).podstawa).toBe(6019.8);
    expect(skladkiSchematu('maly_plus', 9700, 2027).fp).toBe(0);
  });

  it('liniowy: limit miesięczny z roku miesiąca', () => {
    const s: TaxpayerSettings = { ...DEFAULT_SETTINGS, formaOpodatkowania: 'liniowy' };
    const sumy = (miesiac: string) => ({ ...aggregateMonth(miesiac, [fv(miesiac, 50000)], [], s), zusZdrowotna: 2000 });
    const r26 = pitZaliczkaMiesieczna(sumy('2026-12'), s, 14100);
    const r27 = pitZaliczkaMiesieczna(sumy('2027-12'), s, 14100);
    expect(r26.podstawa).toBe(48211.71);
    expect(r27.podstawa).toBe(47095.34);
    expect(r27.opis).toContain('15 100');
  });

  it('ryczałt kwartalny bez chorobowego: styczeń odlicza grudzień 2026, od lutego składki 2027', () => {
    const sales = [fv('2026-12', 24000), fv('2027-01', 25000), fv('2027-02', 25000), fv('2027-03', 25000)];
    const r = rozliczenieRoku(2027, sales, [], uzytkownik, '2027-03-31');
    expect(r.miesiace.map((m) => m.zus.spoleczne)).toEqual([1757.17, 1757.17, 1757.17]);
    expect(r.miesiace.map((m) => m.zus.fp)).toEqual([147.49, 147.49, 147.49]);
    expect(r.miesiace.map((m) => m.zus.zdrowotna)).toEqual([498.35, 498.35, 830.58]);
    expect(r.miesiace.map((m) => m.odliczone.spoleczne)).toEqual([1649.82, 1757.17, 1757.17]);
    const odliczenie = 1649.82 + 2 * 1757.17 + 0.5 * r.miesiace.reduce((a, m) => a + m.odliczone.zdrowotna, 0);
    expect(r.miesiace[2].pit).toBe(Math.round((75000 - odliczenie) * 0.12));
    expect(r.miesiace[2].vat).toBe(17250);
  });

  it('przejście ustawień na kwoty 2027 nie zmienia rozliczenia 2026', () => {
    const sales = Array.from({ length: 12 }, (_, i) => fv(`2026-${String(i + 1).padStart(2, '0')}`, 22000));
    const po = { ...uzytkownik, ...pelnyZusNaRok(uzytkownik, RATES_2027) };
    expect(rozliczenieRoku(2026, sales, [], po, '2026-12-31')).toEqual(rozliczenieRoku(2026, sales, [], uzytkownik, '2026-12-31'));
  });
});
