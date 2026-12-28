import { useSyncExternalStore } from 'react';
import type { SalesInvoice, TaxpayerSettings } from '../../src-shared/tax/types.js';
import { api, type KsefCertyfikatInfo, type KsefStatus } from './api.js';
import { formatDataPL } from './format.js';
import { useStore } from './store.js';

const NR_KSEF = /^\d{10}-\d{8}-[0-9A-F]{6}-?[0-9A-F]{6}-[0-9A-F]{2}$/i;
export const OD_KSEF = '2026-04-01';

export function maNumerKsef(inv: Pick<SalesInvoice, 'ksefId'>): boolean {
  return NR_KSEF.test((inv.ksefId ?? '').trim());
}

export function wKsef(inv: Pick<SalesInvoice, 'ksefId' | 'status'>): boolean {
  return maNumerKsef(inv) || inv.status === 'w_ksef';
}

export function doWyslaniaKsef(inv: SalesInvoice): boolean {
  if (inv.rodzaj === 'proforma' || inv.rodzaj === 'zaliczkowa' || wKsef(inv)) return false;
  return inv.status === 'wystawiona' || (inv.status === 'oplacona' && inv.dataWystawienia >= OD_KSEF);
}

export type MetodaKsef = 'certyfikat' | 'token';

export function metodaKsef(certyfikat: KsefCertyfikatInfo | null | undefined, settings: Pick<TaxpayerSettings, 'ksefToken'>): MetodaKsef | null {
  if (certyfikat?.stan === 'wazny') return 'certyfikat';
  return settings.ksefToken ? 'token' : null;
}

export function waznoscCertyfikatu(c: Pick<KsefCertyfikatInfo, 'stan' | 'dniDoKonca' | 'waznyOd' | 'waznyDo'>): { tone: 'green' | 'amber' | 'red'; tekst: string } {
  if (c.stan === 'wygasl') return { tone: 'red', tekst: `wygasł ${formatDataPL(c.waznyDo)}` };
  if (c.stan === 'przyszly') return { tone: 'amber', tekst: `działa od ${formatDataPL(c.waznyOd)}` };
  if (c.dniDoKonca > 30) return { tone: 'green', tekst: 'ważny' };
  if (c.dniDoKonca < 1) return { tone: 'amber', tekst: 'wygasa w ciągu doby' };
  return { tone: 'amber', tekst: c.dniDoKonca === 1 ? 'wygasa za 1 dzień' : `wygasa za ${c.dniDoKonca} dni` };
}

export async function plikBase64(plik: Blob): Promise<string> {
  if (plik.size > 100_000) throw new Error('Ten plik jest za duży na certyfikat albo klucz.');
  return btoa(Array.from(new Uint8Array(await plik.arrayBuffer()), (b) => String.fromCharCode(b)).join(''));
}

let status: KsefStatus | null = null;
let trwa: Promise<void> | null = null;
const listeners = new Set<() => void>();

export function ustawStatusKsef(s: KsefStatus): void {
  status = s;
  listeners.forEach((l) => l());
}

export function odswiezKsef(): Promise<void> {
  trwa ??= api.ksef.status().then(ustawStatusKsef).finally(() => {
    trwa = null;
  });
  return trwa;
}

export function useKsef(): { certyfikat: KsefCertyfikatInfo | null; metoda: MetodaKsef | null } {
  const { settings } = useStore();
  const s = useSyncExternalStore(
    (fn) => {
      listeners.add(fn);
      if (!status) void odswiezKsef().catch(() => undefined);
      return () => listeners.delete(fn);
    },
    () => status,
    () => status,
  );
  const certyfikat = s?.certyfikat ?? null;
  return { certyfikat, metoda: metodaKsef(certyfikat, settings) };
}
