import type { CostInvoice, MonthlySums, SalesInvoice, TaxpayerSettings } from './types.js';
import { RATES_2026, stawkiNaRok } from './rates2026.js';
import { aggregateMonth, mergeRyczaltSplit, ryczaltPodatek } from './pit.js';
import { costCashOut, round2 } from './vat.js';
import { progRyczaltuNaRok, rozliczenieZdrowotnejRyczalt, zusMiesieczny } from './zus.js';

// Rozliczenie roku miesiąc po miesiącu — jedno źródło prawdy dla Pulpitu, Podatków i terminów.
// Zaliczki PIT liczone narastająco (art. 44 ust. 3a/3f updof), zdrowotna od dochodu
// z poprzedniego miesiąca (art. 81 ust. 2 i 2a ustawy o świadczeniach), VAT z przeniesieniem nadwyżki.

export interface MiesiacRoku {
  miesiac: string; // yyyy-mm
  /** sumy miesiąca w PLN; `zusZdrowotna` = faktycznie należna zdrowotna za miesiąc */
  sums: MonthlySums;
  /** przychód − koszty − społeczne (może być ujemny — strata obniża dochód narastająco) */
  dochod: number;
  zus: { spoleczne: number; zdrowotna: number; zdrowotnaRoczna: number; fp: number; razem: number };
  odliczone: { spoleczne: number; zdrowotna: number };
  /** zaliczka PIT za ten okres (0 w miesiącach 1–2 kwartału przy zaliczkach kwartalnych) */
  pit: number;
  /** VAT do zapłaty za okres po odliczeniu nadwyżki z poprzedniego okresu */
  vat: number;
  /** nadwyżka VAT naliczonego przeniesiona na kolejny okres */
  vatNadwyzka: number;
  /** czy miesiąc kończy okres rozliczeniowy PIT / VAT (miesiąc albo koniec kwartału) */
  koniecOkresuPit: boolean;
  koniecOkresuVat: boolean;
}

export interface RozliczenieRoku {
  rok: number;
  miesiace: MiesiacRoku[];
  kwartalnyPit: boolean;
  kwartalnyVat: boolean;
  przychod: number;
  koszty: number;
  /** faktycznie wydane na koszty (brutto − odzyskany VAT) */
  kosztyGotowka: number;
  zusSpoleczne: number;
  zusZdrowotna: number;
  zusFp: number;
  zusRazem: number;
  pitZaliczki: number;
  vatDoZaplaty: number;
  vatNalezny: number;
  vatNaliczony: number;
  ryczaltSplit: { stawka: number; przychod: number }[];
}

function ym(rok: number, m: number): string {
  return `${rok}-${String(m).padStart(2, '0')}`;
}

/** Ostatni miesiąc roku do rozliczenia: bieżący (dla bieżącego roku) albo późniejszy, jeśli są już dokumenty. */
export function ostatniMiesiacRoku(rok: number, sales: SalesInvoice[], costs: CostInvoice[], dzisISO: string): number {
  const dzisRok = Number(dzisISO.slice(0, 4));
  if (rok < dzisRok) return 12;
  let max = rok === dzisRok ? Number(dzisISO.slice(5, 7)) : 0;
  const pref = `${rok}-`;
  for (const s of sales) if (s.dataSprzedazy.startsWith(pref)) max = Math.max(max, Number(s.dataSprzedazy.slice(5, 7)));
  for (const c of costs) if (c.dataKsiegowania.startsWith(pref)) max = Math.max(max, Number(c.dataKsiegowania.slice(5, 7)));
  return Math.min(12, max);
}

/** Pierwszy miesiąc roku: styczeń albo miesiąc rozpoczęcia działalności. */
export function pierwszyMiesiacRoku(rok: number, settings: TaxpayerSettings): number {
  const start = settings.dataRozpoczeciaDzialalnosci ?? '';
  if (/^\d{4}-\d{2}/.test(start) && Number(start.slice(0, 4)) === rok) return Number(start.slice(5, 7));
  return 1;
}

/** Podatek narastająco do zaliczki na skali: 12% − 300 zł/mies. do 120 000, potem 10 800 + 32% nadwyżki. */
export function podatekNarastajacoSkala(dochodYtd: number, liczbaMiesiecy: number): number {
  const r = RATES_2026;
  const d = Math.max(0, round2(dochodYtd));
  if (d <= r.skalaProg) {
    return Math.max(0, round2(d * r.skalaStawka1 - (r.kwotaZmniejszajaca / 12) * liczbaMiesiecy));
  }
  return round2(r.skalaProg * r.skalaStawka1 - r.kwotaZmniejszajaca + (d - r.skalaProg) * r.skalaStawka2);
}

function maDokumenty(rok: number, sales: SalesInvoice[], costs: CostInvoice[]): boolean {
  const pref = `${rok}-`;
  return sales.some((s) => s.dataSprzedazy.startsWith(pref)) || costs.some((c) => c.dataKsiegowania.startsWith(pref));
}

function przychodNieznany(rok: number, sales: SalesInvoice[], costs: CostInvoice[]): boolean {
  return !maDokumenty(rok, sales, costs) && sales.some((s) => s.dataSprzedazy > `${rok}-12-31`);
}

interface PoprzedniRok {
  grudzien: { spoleczne: number; zdrowotna: number };
  doplataZdrowotnej: number;
}

function poprzedniRok(
  rok: number,
  sales: SalesInvoice[],
  costs: CostInvoice[],
  settings: TaxpayerSettings,
  dzisISO: string,
  zagniezdzony: boolean,
): PoprzedniRok {
  const poprz = rok - 1;
  const grudzienKlucz = ym(poprz, 12);
  const start = settings.dataRozpoczeciaDzialalnosci ?? '';
  const istnial = !/^\d{4}-\d{2}/.test(start) || start.slice(0, 7) <= grudzienKlucz;
  const recznaDoplata =
    settings.zdrowotnaDoplataRok === poprz && typeof settings.zdrowotnaDoplataRoczna === 'number'
      ? Math.max(0, round2(settings.zdrowotnaDoplataRoczna))
      : undefined;
  if (!istnial) return { grudzien: { spoleczne: 0, zdrowotna: 0 }, doplataZdrowotnej: recznaDoplata ?? 0 };

  const ledger = !zagniezdzony && maDokumenty(poprz, sales, costs)
    ? rozliczenieRoku(poprz, sales, costs, settings, dzisISO, { zagniezdzony: true })
    : undefined;
  const grudzienLedger = ledger?.miesiace.find((m) => m.miesiac === grudzienKlucz);

  let grudzien: PoprzedniRok['grudzien'];
  if (grudzienLedger) {
    grudzien = { spoleczne: grudzienLedger.zus.spoleczne, zdrowotna: grudzienLedger.zus.zdrowotna };
  } else {
    const z = zusMiesieczny(settings, undefined, undefined, grudzienKlucz);
    const zdrowotna = settings.formaOpodatkowania === 'ryczalt'
      ? progRyczaltuNaRok(settings.zusZdrowotnaMies, poprz)
      : stawkiNaRok(poprz).zusZdrowotnaMinLiniowy;
    grudzien = { spoleczne: z.spoleczne, zdrowotna };
  }

  let doplataZdrowotnej = recznaDoplata ?? 0;
  if (recznaDoplata === undefined && settings.formaOpodatkowania === 'ryczalt' && ledger && grudzienLedger) {
    doplataZdrowotnej = Math.max(
      0,
      rozliczenieZdrowotnejRyczalt(
        ledger.przychod,
        round2(ledger.miesiace.reduce((a, m) => a + m.odliczone.spoleczne, 0)),
        ledger.zusZdrowotna,
        poprz,
        ledger.miesiace.length,
      ).roznica,
    );
  }
  return { grudzien, doplataZdrowotnej };
}

export function rozliczenieRoku(
  rok: number,
  sales: SalesInvoice[],
  costs: CostInvoice[],
  settings: TaxpayerSettings,
  dzisISO: string,
  opcje: { zagniezdzony?: boolean } = {},
): RozliczenieRoku {
  const od = pierwszyMiesiacRoku(rok, settings);
  const startRok = Number((settings.dataRozpoczeciaDzialalnosci ?? '').slice(0, 4));
  // rok przed rozpoczęciem działalności nie ma żadnych miesięcy
  const doM = startRok > rok ? 0 : ostatniMiesiacRoku(rok, sales, costs, dzisISO);
  const out: MiesiacRoku[] = [];
  const kwartalnyPit = settings.zaliczkaPit === 'kwartalna';
  const kwartalnyVat = settings.okresVat === 'kwartalny';

  // dochód z grudnia poprzedniego roku → zdrowotna za styczeń
  let dochodPoprz = 0;
  if (od === 1) {
    const grudzien = aggregateMonth(ym(rok - 1, 12), sales, costs, settings);
    const start = settings.dataRozpoczeciaDzialalnosci ?? '';
    const listopad = /^\d{4}-\d{2}/.test(start) && start.slice(0, 7) > ym(rok - 1, 11)
      ? 0
      : aggregateMonth(ym(rok - 1, 11), sales, costs, settings).zusSpoleczne;
    dochodPoprz = Math.max(0, round2(grudzien.przychodNetto - grudzien.kosztyNettoPit - listopad));
  }
  const poprz = od === 1 ? poprzedniRok(rok, sales, costs, settings, dzisISO, opcje.zagniezdzony === true) : undefined;
  let doOdliczeniaSpol = poprz?.grudzien.spoleczne ?? 0;
  let doOdliczeniaZdr = poprz?.grudzien.zdrowotna ?? 0;
  const doplataZdrowotnej = poprz?.doplataZdrowotnej ?? 0;
  let przychodYtd = 0;
  let spolYtd = 0;
  let zdrYtd = 0;
  let dochodYtd = 0;
  let pitZaplacone = 0;
  let vatNadwyzka = 0;
  let vatNalOkres = 0;
  let vatNalicOkres = 0;
  let splitOkresu: MonthlySums[] = [];
  let odliczenieOkresu = 0;
  let nadwyzkaOdliczen = 0;

  const bezPrzychodu = przychodNieznany(rok, sales, costs);

  for (let m = od; m <= doM; m++) {
    const key = ym(rok, m);
    const base = aggregateMonth(key, sales, costs, settings);
    przychodYtd = round2(przychodYtd + base.przychodNetto);
    const odlSpol = doOdliczeniaSpol;
    const odlZdr = doOdliczeniaZdr;
    spolYtd = round2(spolYtd + odlSpol);
    zdrYtd = round2(zdrYtd + odlZdr);
    const z = zusMiesieczny(
      settings,
      dochodPoprz,
      base.przychodNetto,
      key,
      settings.formaOpodatkowania === 'ryczalt' && !bezPrzychodu ? Math.max(0, round2(przychodYtd - spolYtd)) : undefined,
    );
    const zdrowotnaRoczna = m === 4 ? doplataZdrowotnej : 0;
    const sums: MonthlySums = { ...base, zusSpoleczne: z.spoleczne, zusZdrowotna: z.zdrowotna };
    const dochod = round2(base.przychodNetto - base.kosztyNettoPit - odlSpol);
    dochodYtd = round2(dochodYtd + dochod);
    splitOkresu.push(sums);
    odliczenieOkresu = round2(odliczenieOkresu + odlSpol + odlZdr * 0.5);

    const koniecOkresuPit = !kwartalnyPit || m % 3 === 0;
    let pit = 0;
    if (koniecOkresuPit) {
      let podatekYtd: number;
      if (settings.formaOpodatkowania === 'ryczalt') {
        const zPozycji = mergeRyczaltSplit(splitOkresu);
        const split = zPozycji.length > 0
          ? zPozycji
          : [{ stawka: settings.stawkaRyczaltu, przychod: round2(splitOkresu.reduce((a, x) => a + x.przychodNetto, 0)) }];
        const przychodOkresu = round2(split.reduce((a, p) => a + p.przychod, 0));
        const odliczenie = round2(odliczenieOkresu + nadwyzkaOdliczen);
        const odliczone = Math.min(odliczenie, Math.max(0, przychodOkresu));
        nadwyzkaOdliczen = round2(odliczenie - odliczone);
        podatekYtd = round2(pitZaplacone + ryczaltPodatek(split, settings.stawkaRyczaltu, odliczone));
        splitOkresu = [];
        odliczenieOkresu = 0;
      } else if (settings.formaOpodatkowania === 'liniowy') {
        const zdrOdl = Math.min(zdrYtd, stawkiNaRok(rok).liniowyZdrowotnaLimitRoczny);
        podatekYtd = round2(Math.max(0, dochodYtd - zdrOdl) * RATES_2026.liniowyStawka);
      } else {
        podatekYtd = podatekNarastajacoSkala(dochodYtd, m - od + 1);
      }
      // zaliczki zaokrągla się do pełnych złotych (art. 63 § 1 Ordynacji)
      pit = Math.max(0, Math.round(podatekYtd - pitZaplacone));
      pitZaplacone += pit;
    }

    vatNalOkres = round2(vatNalOkres + base.vatNalezny);
    vatNalicOkres = round2(vatNalicOkres + base.vatNaliczony);
    const koniecOkresuVat = !kwartalnyVat || m % 3 === 0;
    let vat = 0;
    if (koniecOkresuVat) {
      if (settings.vatowiec) {
        const saldo = Math.round(vatNalOkres) - Math.round(vatNalicOkres) - vatNadwyzka;
        // VAT do zapłaty też w pełnych złotych (P_51 w JPK)
        vat = saldo > 0 ? saldo : 0;
        vatNadwyzka = saldo < 0 ? -saldo : 0;
      }
      vatNalOkres = 0;
      vatNalicOkres = 0;
    }

    out.push({
      miesiac: key,
      sums,
      dochod,
      zus: { spoleczne: z.spoleczne, zdrowotna: z.zdrowotna, zdrowotnaRoczna, fp: z.fp, razem: round2(z.razem + zdrowotnaRoczna) },
      odliczone: { spoleczne: odlSpol, zdrowotna: odlZdr },
      pit,
      vat,
      vatNadwyzka,
      koniecOkresuPit,
      koniecOkresuVat,
    });
    dochodPoprz = Math.max(0, dochod);
    doOdliczeniaSpol = z.spoleczne;
    doOdliczeniaZdr = round2(z.zdrowotna + zdrowotnaRoczna);
  }

  const sum = (f: (x: MiesiacRoku) => number): number => round2(out.reduce((a, x) => a + f(x), 0));
  const zakres = new Set(out.map((x) => x.miesiac));
  const kosztyGotowka = round2(
    costs.filter((c) => zakres.has(c.dataKsiegowania.slice(0, 7))).reduce((a, c) => a + costCashOut(c, settings.vatowiec), 0),
  );
  return {
    kosztyGotowka,
    rok,
    miesiace: out,
    kwartalnyPit,
    kwartalnyVat,
    przychod: sum((x) => x.sums.przychodNetto),
    koszty: sum((x) => x.sums.kosztyNettoPit),
    zusSpoleczne: sum((x) => x.zus.spoleczne),
    zusZdrowotna: sum((x) => x.zus.zdrowotna),
    zusFp: sum((x) => x.zus.fp),
    zusRazem: sum((x) => x.zus.razem),
    pitZaliczki: sum((x) => x.pit),
    vatDoZaplaty: sum((x) => x.vat),
    vatNalezny: sum((x) => x.sums.vatNalezny),
    vatNaliczony: sum((x) => x.sums.vatNaliczony),
    ryczaltSplit: mergeRyczaltSplit(out.map((x) => x.sums)),
  };
}

export interface Zobowiazanie {
  id: string;
  rodzaj: 'pit' | 'zus' | 'vat';
  tytul: string;
  /** okres, którego dotyczy (yyyy-mm albo yyyy-Qn) */
  okres: string;
  termin: string; // yyyy-mm-dd (przed przesunięciem na dzień roboczy)
  kwota: number;
}

function terminPo(miesiac: string, dzien: number): string {
  const [y, m] = miesiac.split('-').map(Number);
  const ny = m === 12 ? y + 1 : y;
  const nm = m === 12 ? 1 : m + 1;
  return `${ny}-${String(nm).padStart(2, '0')}-${String(dzien).padStart(2, '0')}`;
}

/** Zobowiązania wynikające z rozliczenia (PIT 20., ZUS 20., VAT 25. po okresie). ID zgodne z kalendarzem Terminy. */
export function zobowiazaniaRoku(r: RozliczenieRoku): Zobowiazanie[] {
  const out: Zobowiazanie[] = [];
  for (const m of r.miesiace) {
    const q = Math.floor((Number(m.miesiac.slice(5, 7)) - 1) / 3) + 1;
    const terminPit = terminPo(m.miesiac, 20);
    const terminVat = terminPo(m.miesiac, 25);
    out.push({
      id: `${terminPit.slice(0, 7)}-zus`,
      rodzaj: 'zus',
      tytul: 'ZUS (DRA + przelew na NRS)',
      okres: m.miesiac,
      termin: terminPit,
      kwota: m.zus.razem,
    });
    const kwartal = `${m.miesiac.slice(0, 4)}-Q${q}`;
    if (m.koniecOkresuPit) {
      out.push({
        id: `${terminPit.slice(0, 7)}-pit`,
        rodzaj: 'pit',
        tytul: 'Zaliczka PIT (mikrorachunek)',
        okres: r.kwartalnyPit ? kwartal : m.miesiac,
        termin: terminPit,
        kwota: m.pit,
      });
    }
    if (m.koniecOkresuVat) {
      out.push({
        id: `${terminVat.slice(0, 7)}-vat`,
        rodzaj: 'vat',
        tytul: 'VAT (JPK_V7 + przelew na mikrorachunek)',
        okres: r.kwartalnyVat ? kwartal : m.miesiac,
        termin: terminVat,
        kwota: m.vat,
      });
    }
  }
  return out;
}
