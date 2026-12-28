import { useSyncExternalStore } from 'react';
import { ApiError, req } from './http.js';

export type Metoda = 'POST' | 'PUT' | 'PATCH' | 'DELETE';

export interface Operacja {
  id: string;
  metoda: Metoda;
  sciezka: string;
  tresc?: unknown;
}

const KEY = 'frank-kolejka';
const PONOW_MS = 15000;
const LIMIT_KEEPALIVE = 60000;

let pamiec: Operacja[] | null = null;
let trwa: Promise<boolean> | null = null;
let zegar: ReturnType<typeof setTimeout> | undefined;
let wersja = 0;
let seq = 0;
const listeners = new Set<() => void>();
let naOdrzucenie: (op: Operacja, e: ApiError) => void = () => {};
let naStan: (polaczono: boolean) => void = () => {};

function wczytaj(): Operacja[] {
  if (pamiec) return pamiec;
  try {
    const v = JSON.parse(localStorage.getItem(KEY) ?? '[]') as unknown;
    return Array.isArray(v) ? (v as Operacja[]) : [];
  } catch {
    return [];
  }
}

function zapisz(ops: Operacja[]): void {
  try {
    if (ops.length === 0) localStorage.removeItem(KEY);
    else localStorage.setItem(KEY, JSON.stringify(ops));
    pamiec = null;
  } catch {
    pamiec = ops;
  }
  listeners.forEach((l) => l());
}

export function dolacz(ops: Operacja[], nowa: Operacja): Operacja[] {
  const i = ops.map((o) => o.sciezka).lastIndexOf(nowa.sciezka);
  const poprzednia = i >= 0 ? ops[i] : undefined;
  if (!poprzednia || poprzednia.metoda !== nowa.metoda || nowa.metoda === 'POST') return [...ops, nowa];
  const tresc = nowa.metoda === 'PATCH'
    ? { ...(poprzednia.tresc as object), ...(nowa.tresc as object) }
    : nowa.tresc;
  return [...ops.slice(0, i), { ...nowa, tresc }, ...ops.slice(i + 1)];
}

export function skonfigurujKolejke(o: {
  naOdrzucenie: (op: Operacja, e: ApiError) => void;
  naStan: (polaczono: boolean) => void;
}): void {
  naOdrzucenie = o.naOdrzucenie;
  naStan = o.naStan;
}

export function zlec(metoda: Metoda, sciezka: string, tresc?: unknown, opoznienieMs = 0): void {
  wersja += 1;
  seq += 1;
  const id = `${Date.now().toString(36)}-${seq}-${Math.random().toString(36).slice(2, 8)}`;
  zapisz(dolacz(wczytaj(), { id, metoda, sciezka, tresc }));
  zaplanuj(opoznienieMs);
}

function zaplanuj(ms: number): void {
  if (zegar) clearTimeout(zegar);
  zegar = setTimeout(() => {
    zegar = undefined;
    void oproznij();
  }, ms);
}

async function wyslij(op: Operacja): Promise<void> {
  const tresc = op.tresc === undefined ? undefined : JSON.stringify(op.tresc);
  await req(op.sciezka, {
    method: op.metoda,
    body: tresc,
    keepalive: (tresc?.length ?? 0) < LIMIT_KEEPALIVE,
  }, 20000);
}

function trwaleOdrzucona(e: unknown): e is ApiError {
  return e instanceof ApiError && e.status >= 400 && e.status < 500 && e.status !== 408 && e.status !== 429;
}

async function petla(): Promise<boolean> {
  for (;;) {
    const op = wczytaj()[0];
    if (!op) {
      naStan(true);
      return true;
    }
    try {
      await wyslij(op);
    } catch (e) {
      if (!trwaleOdrzucona(e)) {
        naStan(false);
        zaplanuj(PONOW_MS);
        return false;
      }
      if (!(op.metoda === 'DELETE' && e.status === 404)) naOdrzucenie(op, e);
    }
    zapisz(wczytaj().filter((o) => o.id !== op.id));
  }
}

async function podBlokada(): Promise<boolean> {
  const locks = typeof navigator !== 'undefined' ? navigator.locks : undefined;
  return locks ? locks.request('frank-kolejka', petla) : petla();
}

export function oproznij(): Promise<boolean> {
  if (zegar) {
    clearTimeout(zegar);
    zegar = undefined;
  }
  trwa ??= podBlokada().finally(() => {
    trwa = null;
  });
  return trwa;
}

export async function poZapisie<T>(fn: () => Promise<T>): Promise<T> {
  if (oczekujace() > 0 && !(await oproznij()) && oczekujace() > 0)
    throw new Error('Ostatnie zmiany nie zapisały się jeszcze na serwerze. Sprawdź, czy Frank działa, i spróbuj ponownie.');
  return fn();
}

export function oczekujace(): number {
  return wczytaj().length;
}

export function wersjaZmian(): number {
  return wersja;
}

export function useOczekujace(): number {
  return useSyncExternalStore(
    (fn) => {
      listeners.add(fn);
      return () => listeners.delete(fn);
    },
    oczekujace,
    () => 0,
  );
}

if (typeof window !== 'undefined') {
  window.addEventListener('pagehide', () => {
    if (oczekujace() > 0) void oproznij();
  });
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden' && oczekujace() > 0) void oproznij();
  });
}
