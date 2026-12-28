import { useMemo, useSyncExternalStore } from 'react';
import type { TaxpayerSettings } from '../../src-shared/tax/types.js';
import { api, type Wysylka } from './api.js';
import { addDaysISO, formatDataPL, todayISO } from './format.js';
import { useStore } from './store.js';
import { dzienRoboczy, przesunNaRoboczy } from './terminy.js';

export type StanDeklaracji = 'przyjeta' | 'wyslana' | 'odrzucona' | 'przygotowana' | 'do_wyslania' | 'niepotwierdzona' | 'przyszla';

export interface Deklaracja {
  typ: 'jpk' | 'zus' | 'pit';
  formularz: string;
  okres: string;
  termin: string;
  stan: StanDeklaracji;
  wpis?: Wysylka;
}

function nastepnyMiesiac(okres: string): { rok: number; miesiac: number } {
  const rok = Number(okres.slice(0, 4));
  const m = Number(okres.slice(5, 7));
  return m === 12 ? { rok: rok + 1, miesiac: 1 } : { rok, miesiac: m + 1 };
}

export function terminDeklaracji(typ: Deklaracja['typ'], okres: string): string {
  if (typ === 'pit') return przesunNaRoboczy(`${Number(okres) + 1}-04-30`);
  const n = nastepnyMiesiac(okres);
  return dzienRoboczy(n.rok, n.miesiac, typ === 'jpk' ? 25 : 20);
}

export function formularzPit(settings: Pick<TaxpayerSettings, 'formaOpodatkowania'>): string {
  return settings.formaOpodatkowania === 'liniowy' ? 'PIT-36L' : settings.formaOpodatkowania === 'ryczalt' ? 'PIT-28' : 'PIT-36';
}

const WAGA = { przyjeta: 3, wyslana: 3, przygotowana: 2, odrzucona: 1 } as const;

export function wybierzWpis(wysylki: Wysylka[], typ: Deklaracja['typ'], okres: string): Wysylka | undefined {
  return wysylki
    .filter((w) => w.typ === typ && w.okres === okres)
    .sort((a, b) => WAGA[b.status] - WAGA[a.status] || b.dataWyslania.localeCompare(a.dataWyslania))[0];
}

export function deklaracja(
  typ: Deklaracja['typ'], formularz: string, okres: string, wysylki: Wysylka[], dzis: string,
): Deklaracja {
  const wpis = wybierzWpis(wysylki, typ, okres);
  const termin = terminDeklaracji(typ, okres);
  const okresTrwa = typ === 'pit' ? dzis.slice(0, 4) <= okres : dzis.slice(0, 7) <= okres;
  const stan: StanDeklaracji = wpis?.status ?? (okresTrwa ? 'przyszla' : termin < dzis ? 'niepotwierdzona' : 'do_wyslania');
  return { typ, formularz: wpis?.formularz || formularz, okres, termin, stan, wpis };
}

export function deklaracjeMiesiecy(
  miesiace: string[], wysylki: Wysylka[], settings: Pick<TaxpayerSettings, 'vatowiec' | 'okresVat'>, dzis: string,
): { miesiac: string; jpk?: Deklaracja; zus: Deklaracja }[] {
  const jpk = settings.okresVat === 'kwartalny' ? 'JPK_V7K' : 'JPK_V7M';
  return miesiace.map((m) => ({
    miesiac: m,
    jpk: settings.vatowiec ? deklaracja('jpk', jpk, m, wysylki, dzis) : undefined,
    zus: deklaracja('zus', 'ZUS DRA', m, wysylki, dzis),
  }));
}

export function lataDeklaracji(dostepne: number[], wysylki: Wysylka[]): number[] {
  const zHistorii = wysylki.filter((w) => w.typ !== 'ksef').map((w) => Number(w.okres.slice(0, 4)));
  return [...new Set([...dostepne, ...zHistorii])].sort((a, b) => b - a);
}

export function opisZrodla(w: Pick<Wysylka, 'zrodlo'>): string {
  return w.zrodlo === 'ifirma' ? 'z iFirma' : w.zrodlo === 'recznie' ? 'oznaczone ręcznie' : '';
}

export function terminTekst(termin: string, dzis: string): string {
  if (termin < dzis) return `termin minął ${formatDataPL(termin)}`;
  if (termin === dzis) return 'termin dziś';
  return `termin ${formatDataPL(termin)}`;
}

export function czyZalatwiona(d: Deklaracja): boolean {
  return d.stan === 'przyjeta' || d.stan === 'wyslana';
}

let wysylki: Wysylka[] = [];
let wczytane = false;
let trwa: Promise<void> | null = null;
const listeners = new Set<() => void>();

export function odswiezWysylki(): Promise<void> {
  trwa ??= api.wysylki.lista()
    .then((w) => {
      wysylki = w;
      wczytane = true;
      listeners.forEach((l) => l());
    })
    .finally(() => {
      trwa = null;
    });
  return trwa;
}

export function useWysylki(): Wysylka[] {
  return useSyncExternalStore(
    (fn) => {
      listeners.add(fn);
      if (!wczytane) void odswiezWysylki().catch(() => undefined);
      return () => listeners.delete(fn);
    },
    () => wysylki,
    () => wysylki,
  );
}

export function wysylkiWczytane(): boolean {
  return wczytane;
}

export function usePilneDeklaracje(): Deklaracja[] {
  const w = useWysylki();
  const { settings, sales, costs } = useStore();
  const dzis = todayISO();
  return useMemo(() => {
    if (!wczytane || (sales.length === 0 && costs.length === 0)) return [];
    const biezacy = `${dzis.slice(0, 7)}-01`;
    const poprzedni = addDaysISO(biezacy, -1).slice(0, 7);
    const start = (settings.dataRozpoczeciaDzialalnosci ?? '').slice(0, 7);
    if (start && poprzedni < start) return [];
    const [d] = deklaracjeMiesiecy([poprzedni], w, settings, dzis);
    return [d.jpk, d.zus].filter((x): x is Deklaracja =>
      !!x && !czyZalatwiona(x) && x.termin <= addDaysISO(dzis, 10));
  }, [w, settings, sales.length, costs.length, dzis]);
}
