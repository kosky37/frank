import { useSyncExternalStore } from 'react';
import { req } from './http.js';
import { zlec } from './kolejka.js';

export type KluczMagazynu =
  | 'frank-terminy'
  | 'frank-korekta-dra'
  | 'frank-srodki-trwale'
  | 'frank-przebieg'
  | 'frank-firma-logo'
  | 'frank-pit-roczny';

const KLUCZE: KluczMagazynu[] = [
  'frank-terminy', 'frank-korekta-dra', 'frank-srodki-trwale', 'frank-przebieg', 'frank-firma-logo',
  'frank-pit-roczny',
];
const KEY_ZDJECIA = 'frank-cost-photos';
const KEY_MIGRACJA = 'frank-magazyn-przeniesiony';

const listeners = new Set<() => void>();
const pamiec = new Map<string, unknown>();

function parsuj(surowe: string): unknown {
  try {
    return JSON.parse(surowe);
  } catch {
    return surowe;
  }
}

function zLokalnego(klucz: string): unknown {
  try {
    const v = localStorage.getItem(klucz);
    return v === null ? undefined : parsuj(v);
  } catch {
    return undefined;
  }
}

function doLokalnego(klucz: string, wartosc: unknown): void {
  try {
    if (wartosc === undefined) localStorage.removeItem(klucz);
    else localStorage.setItem(klucz, JSON.stringify(wartosc));
  } catch {
    return;
  }
}

export function czytajMagazyn<T>(klucz: KluczMagazynu, domyslna: T): T {
  if (!pamiec.has(klucz)) pamiec.set(klucz, zLokalnego(klucz));
  const v = pamiec.get(klucz);
  return v === undefined || v === null ? domyslna : (v as T);
}

export function zapiszMagazyn(klucz: KluczMagazynu, wartosc: unknown): void {
  pamiec.set(klucz, wartosc);
  doLokalnego(klucz, wartosc);
  zlec('PUT', `/magazyn/${klucz}`, wartosc ?? null, 300);
  listeners.forEach((l) => l());
}

export function useMagazyn<T>(klucz: KluczMagazynu, domyslna: T): T {
  return useSyncExternalStore(
    (fn) => {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    () => czytajMagazyn(klucz, domyslna),
    () => domyslna,
  );
}

function pusta(v: unknown): boolean {
  if (v === undefined || v === null || v === '') return true;
  if (Array.isArray(v)) return v.length === 0;
  return typeof v === 'object' && Object.keys(v).length === 0;
}

export function polacz(serwer: unknown, lokalna: unknown): unknown {
  if (pusta(serwer)) return lokalna;
  if (pusta(lokalna)) return serwer;
  if (Array.isArray(serwer) && Array.isArray(lokalna)) {
    const ids = new Set(serwer.map((x) => (x as { id?: string }).id));
    return [...serwer, ...lokalna.filter((x) => !ids.has((x as { id?: string }).id))];
  }
  if (typeof serwer === 'object' && typeof lokalna === 'object' && !Array.isArray(serwer) && !Array.isArray(lokalna))
    return { ...lokalna, ...serwer };
  return serwer;
}

function przeniesZdjecia(): void {
  const mapa = zLokalnego(KEY_ZDJECIA);
  if (typeof mapa !== 'object' || mapa === null) return;
  for (const [id, dataUrl] of Object.entries(mapa)) zlec('PUT', `/magazyn/${encodeURIComponent(`foto:${id}`)}`, dataUrl);
  doLokalnego(KEY_ZDJECIA, undefined);
}

export async function pobierzMagazyn(): Promise<Record<string, unknown>> {
  return req<Record<string, unknown>>('/magazyn');
}

export function zastosujMagazyn(serwer: Record<string, unknown>): void {
  const przeniesiony = zLokalnego(KEY_MIGRACJA) === 1;
  for (const klucz of KLUCZE) {
    const zSerwera = serwer[klucz] ?? undefined;
    const lokalna = przeniesiony ? undefined : zLokalnego(klucz);
    const wynik = przeniesiony ? zSerwera : polacz(zSerwera, lokalna);
    pamiec.set(klucz, wynik);
    doLokalnego(klucz, wynik);
    if (!pusta(wynik) && JSON.stringify(wynik) !== JSON.stringify(zSerwera)) zlec('PUT', `/magazyn/${klucz}`, wynik);
  }
  if (!przeniesiony) {
    przeniesZdjecia();
    doLokalnego(KEY_MIGRACJA, 1);
  }
  listeners.forEach((l) => l());
}

export async function wczytajZdjecie(id: string): Promise<string | null> {
  try {
    return (await req<string | undefined>(`/magazyn/${encodeURIComponent(`foto:${id}`)}`)) ?? null;
  } catch {
    return null;
  }
}

export function zapiszZdjecie(id: string, dataUrl: string): void {
  zlec('PUT', `/magazyn/${encodeURIComponent(`foto:${id}`)}`, dataUrl);
}

export function usunZdjecie(id: string): void {
  zlec('DELETE', `/magazyn/${encodeURIComponent(`foto:${id}`)}`);
}
