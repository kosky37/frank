import { useSyncExternalStore } from 'react';
import type { CostInvoice, SalesInvoice, TaxpayerSettings } from '../../src-shared/tax/types.js';
import { DEFAULT_SETTINGS } from '../../src-shared/tax/rates2026.js';
import { api, bladApi, mapSettingsOut, type ContractorFull } from './api.js';
import { oczekujace, oproznij, skonfigurujKolejke, wersjaZmian, zlec } from './kolejka.js';
import { pobierzMagazyn, usunZdjecie, zastosujMagazyn } from './magazyn.js';
import { toast } from '../components/ui.js';

export interface Store {
  sales: SalesInvoice[];
  costs: CostInvoice[];
  settings: TaxpayerSettings;
  contractors: ContractorFull[];
}

export type BackendStatus = 'unknown' | 'online' | 'local';

const KEY = 'frank-jdg-v1';

const DEMO_IDS = new Set(['demo1', 'demo-c1', 'demo-c2']);

function pustyStan(): Store {
  return { sales: [], costs: [], settings: DEFAULT_SETTINGS, contractors: [] };
}

function normalizeSettings(s: TaxpayerSettings): TaxpayerSettings {
  const raw = s as TaxpayerSettings & Record<string, unknown>;
  const fpLegacy = raw['zusFpMies'];
  let zusFPMies = s.zusFPMies;
  if ((zusFPMies === undefined || zusFPMies === null || !Number.isFinite(zusFPMies)) && typeof fpLegacy === 'number' && Number.isFinite(fpLegacy)) {
    zusFPMies = fpLegacy;
  }
  if (!Number.isFinite(zusFPMies)) zusFPMies = DEFAULT_SETTINGS.zusFPMies;
  const zusSpoleczneMies = Number.isFinite(s.zusSpoleczneMies) ? s.zusSpoleczneMies : DEFAULT_SETTINGS.zusSpoleczneMies;
  const zusZdrowotnaMies = Number.isFinite(s.zusZdrowotnaMies) ? s.zusZdrowotnaMies : DEFAULT_SETTINGS.zusZdrowotnaMies;
  return { ...s, zusFPMies, zusSpoleczneMies, zusZdrowotnaMies };
}

function loadLocal(): Store {
  try {
    const raw = localStorage.getItem(KEY);
    if (raw) {
      const p = JSON.parse(raw) as Store;
      return {
        sales: (p.sales ?? []).filter((x) => !DEMO_IDS.has(x.id)),
        costs: (p.costs ?? []).filter((x) => !DEMO_IDS.has(x.id)),
        settings: normalizeSettings(p.settings ?? DEFAULT_SETTINGS),
        contractors: p.contractors ?? [],
      };
    }
  } catch {
    /* ignore */
  }
  return pustyStan();
}

let state: Store =
  typeof localStorage !== 'undefined'
    ? loadLocal()
    : pustyStan();
let backend: BackendStatus = 'unknown';
const listeners = new Set<() => void>();

function persist(): void {
  try {
    localStorage.setItem(KEY, JSON.stringify(state));
  } catch {
    /* ignore */
  }
}

function emit(): void {
  listeners.forEach((l) => l());
}

function subscribe(fn: () => void): () => void {
  listeners.add(fn);
  return () => {
    listeners.delete(fn);
  };
}

function ustawBackend(b: BackendStatus): void {
  if (backend === b) return;
  backend = b;
  emit();
}

async function pobierzWszystko(): Promise<boolean> {
  for (let proba = 0; proba < 5; proba++) {
    if (oczekujace() > 0 && !(await oproznij())) return false;
    const wersja = wersjaZmian();
    const [sales, costs, settings, contractors, magazyn] = await Promise.all([
      api.sales(),
      api.costs(),
      api.settings(),
      api.contractors(),
      pobierzMagazyn(),
    ]);
    if (wersja !== wersjaZmian() || oczekujace() > 0) continue;
    state = { sales, costs, settings, contractors };
    ostatnieOdswiezenie = Date.now();
    persist();
    zastosujMagazyn(magazyn);
    return true;
  }
  return true;
}

let ostatnieOdswiezenie = 0;
let odswiezanie: Promise<boolean> | null = null;

export function odswiezStore(): Promise<boolean> {
  odswiezanie ??= pobierzWszystko()
    .catch(() => false)
    .then((ok) => {
      backend = ok ? 'online' : 'local';
      emit();
      return ok;
    })
    .finally(() => {
      odswiezanie = null;
    });
  return odswiezanie;
}

export async function initStore(): Promise<BackendStatus> {
  skonfigurujKolejke({
    naOdrzucenie: (op, e) => {
      console.warn('Serwer odrzucił zmianę', op.metoda, op.sciezka, e.status);
      toast(`Serwer odrzucił zmianę: ${bladApi(e)}`, 'err');
      void odswiezStore();
    },
    naStan: (polaczono) => {
      if (!polaczono) ustawBackend('local');
    },
  });
  await odswiezStore();
  setInterval(() => {
    if (backend !== 'online') void odswiezStore();
  }, 15000);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'visible' && Date.now() - ostatnieOdswiezenie > 30000) void odswiezStore();
  });
  return backend;
}

export function getStore(): Store {
  return state;
}

export function useStore(): Store {
  return useSyncExternalStore(subscribe, getStore, getStore);
}

export function getBackend(): BackendStatus {
  return backend;
}

export function useBackend(): BackendStatus {
  return useSyncExternalStore(subscribe, getBackend, getBackend);
}

// --- wybrany rok rozliczeniowy (wspólny dla Pulpitu, Podatków i Terminów) ---

const ROK_KEY = 'frank-rok';
let rokWybrany = (() => {
  const teraz = new Date().getFullYear();
  try {
    const v = Number(localStorage.getItem(ROK_KEY));
    return v >= 2020 && v <= teraz + 1 ? v : teraz;
  } catch {
    return teraz;
  }
})();
const rokListeners = new Set<() => void>();

export function ustawRok(rok: number): void {
  rokWybrany = rok;
  try {
    localStorage.setItem(ROK_KEY, String(rok));
  } catch {
    /* ignore */
  }
  rokListeners.forEach((l) => l());
}

export function useRok(): number {
  return useSyncExternalStore(
    (fn) => {
      rokListeners.add(fn);
      return () => rokListeners.delete(fn);
    },
    () => rokWybrany,
    () => rokWybrany,
  );
}

/** Lata do wyboru: od najstarszego dokumentu do bieżącego. */
export function dostepneLata(s: Store): number[] {
  const teraz = new Date().getFullYear();
  let min = teraz;
  for (const x of s.sales) min = Math.min(min, Number(x.dataSprzedazy.slice(0, 4)) || teraz);
  for (const x of s.costs) min = Math.min(min, Number(x.dataKsiegowania.slice(0, 4)) || teraz);
  const out: number[] = [];
  for (let r = teraz; r >= Math.max(2020, min); r--) out.push(r);
  return out;
}

export function addSale(inv: SalesInvoice): void {
  state = { ...state, sales: [...state.sales, inv] };
  persist();
  emit();
  zlec('POST', '/sales', inv);
}

export function removeSale(id: string): void {
  state = { ...state, sales: state.sales.filter((x) => x.id !== id) };
  persist();
  emit();
  zlec('DELETE', `/sales/${encodeURIComponent(id)}`);
}

export function updateSale(inv: SalesInvoice): void {
  state = { ...state, sales: state.sales.map((x) => (x.id === inv.id ? inv : x)) };
  persist();
  emit();
  zlec('PUT', `/sales/${encodeURIComponent(inv.id)}`, inv);
}

export function addCost(c: CostInvoice): void {
  state = { ...state, costs: [...state.costs, c] };
  persist();
  emit();
  zlec('POST', '/costs', c);
}

export function removeCost(id: string): void {
  state = { ...state, costs: state.costs.filter((x) => x.id !== id) };
  persist();
  emit();
  zlec('DELETE', `/costs/${encodeURIComponent(id)}`);
  usunZdjecie(id);
}

export function updateCost(c: CostInvoice): void {
  state = { ...state, costs: state.costs.map((x) => (x.id === c.id ? c : x)) };
  persist();
  emit();
  zlec('PUT', `/costs/${encodeURIComponent(c.id)}`, c);
}

export function addContractor(c: ContractorFull): void {
  state = { ...state, contractors: [...state.contractors, c].sort((a, b) => a.nazwa.localeCompare(b.nazwa)) };
  persist();
  emit();
  zlec('POST', '/kontrahenci', c);
}

export function updateContractor(c: ContractorFull): void {
  state = { ...state, contractors: state.contractors.map((x) => (x.id === c.id ? c : x)) };
  persist();
  emit();
  zlec('PUT', `/kontrahenci/${encodeURIComponent(c.id)}`, c);
}

export function removeContractor(id: string): void {
  state = { ...state, contractors: state.contractors.filter((x) => x.id !== id) };
  persist();
  emit();
  zlec('DELETE', `/kontrahenci/${encodeURIComponent(id)}`);
}

export function updateSettings(patch: Partial<TaxpayerSettings>): void {
  state = { ...state, settings: { ...state.settings, ...patch } };
  persist();
  emit();
  zlec('PATCH', '/settings', mapSettingsOut(patch), 400);
}

export function uid(prefix: string): string {
  return `${prefix}-${Date.now().toString(36)}-${Math.floor(Math.random() * 1e6).toString(36)}`;
}
