import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { api, type KsefCertyfikatInfo } from './api.js';
import { kosztZKsef, metodaKsef, plikBase64, waznoscCertyfikatu } from './ksef.js';

const cert = (z: Partial<KsefCertyfikatInfo> = {}): KsefCertyfikatInfo => ({
  wlasciciel: 'Jan Kowalski', nip: '5260000005', numerSeryjny: '01', rodzajKlucza: 'EC 256',
  waznyOd: '2026-12-28', waznyDo: '2028-12-27', dniDoKonca: 730, stan: 'wazny', dodano: '2026-12-28T10:00:00+01:00', ...z,
});

describe('certyfikat KSeF', () => {
  it('ważny certyfikat ma pierwszeństwo, token jest zapasowy', () => {
    expect(metodaKsef(cert(), { ksefToken: 'T' })).toBe('certyfikat');
    expect(metodaKsef(cert(), {})).toBe('certyfikat');
    expect(metodaKsef(cert({ stan: 'wygasl' }), { ksefToken: 'T' })).toBe('token');
    expect(metodaKsef(cert({ stan: 'przyszly' }), {})).toBeNull();
    expect(metodaKsef(null, { ksefToken: null })).toBeNull();
  });

  it('opisuje ważność', () => {
    expect(waznoscCertyfikatu(cert())).toEqual({ tone: 'green', tekst: 'ważny' });
    expect(waznoscCertyfikatu(cert({ dniDoKonca: 30 }))).toEqual({ tone: 'amber', tekst: 'wygasa za 30 dni' });
    expect(waznoscCertyfikatu(cert({ dniDoKonca: 1 })).tekst).toBe('wygasa za 1 dzień');
    expect(waznoscCertyfikatu(cert({ dniDoKonca: 0 })).tekst).toBe('wygasa w ciągu doby');
    expect(waznoscCertyfikatu(cert({ stan: 'wygasl', dniDoKonca: -1 }))).toEqual({ tone: 'red', tekst: 'wygasł 27.12.2028' });
    expect(waznoscCertyfikatu(cert({ stan: 'przyszly' })).tekst).toBe('działa od 28.12.2026');
  });

  it('koduje pliki binarne i odrzuca za duże', async () => {
    expect(await plikBase64(new Blob([new Uint8Array([0, 255, 48, 130])]))).toBe('AP8wgg==');
    await expect(plikBase64(new Blob([new Uint8Array(100_001)]))).rejects.toThrow('za duży');
  });

  describe('koszt z KSeF', () => {
    const meta = { ksefNumber: 'K-1', invoiceNumber: 'EU/7', issueDate: '2026-12-18T10:00:00Z', seller: { nip: '7792433421', name: null }, netAmount: 1000, grossAmount: 1230, vatAmount: 230 };

    it('złotówki przepisuje bez zmian', () => {
      expect(kosztZKsef(meta)).toMatchObject({ netto: 1000, vatNaliczonyDowolny: 230, dataZakupu: '2026-12-18', wystawca: 'NIP 7792433421', opis: 'Import z KSeF (K-1)' });
    });

    it('walutę przelicza na złote po kursie', () => {
      expect(kosztZKsef({ ...meta, currency: 'EUR' }, 4.2567)).toMatchObject({ netto: 4256.7, vatNaliczonyDowolny: 979.04, opis: 'Import z KSeF (K-1; netto 1000,00 EUR, kurs NBP 4,2567)' });
    });
  });

  describe('zapis', () => {
    const zapisane: string[] = [];
    beforeEach(() => {
      zapisane.length = 0;
      vi.stubGlobal('localStorage', { getItem: () => null, setItem: (_: string, v: string) => void zapisane.push(v), removeItem: () => undefined });
    });
    afterEach(() => vi.unstubAllGlobals());

    it('klucz nie trafia do pamięci przeglądarki, nawet gdy serwer nie działa', async () => {
      vi.stubGlobal('fetch', async () => { throw new TypeError('offline'); });
      await expect(api.ksef.zapiszCertyfikat({ certyfikat: 'C', klucz: 'KLUCZ', haslo: 'HASLO' })).rejects.toThrow();
      expect(zapisane).toEqual([]);
    });
  });
});
