import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { SalesInvoice } from '../../src-shared/tax/types.js';
import type { Wysylka } from './api.js';
import { deklaracja, deklaracjeMiesiecy, lataDeklaracji, opisZrodla, terminDeklaracji } from './deklaracje.js';
import { dolacz, oczekujace, oproznij, skonfigurujKolejke, zlec, type Operacja } from './kolejka.js';
import { doWyslaniaKsef, maNumerKsef } from './ksef.js';
import { polacz } from './magazyn.js';

const op = (id: string, metoda: Operacja['metoda'], sciezka: string, tresc?: unknown): Operacja => ({ id, metoda, sciezka, tresc });

describe('kolejka zmian', () => {
  const pamiec = new Map<string, string>();
  const wyslane: { url: string; body: unknown }[] = [];
  let odpowiedz: () => Response = () => new Response(null, { status: 204 });

  beforeEach(() => {
    pamiec.clear();
    wyslane.length = 0;
    odpowiedz = () => new Response(null, { status: 204 });
    vi.stubGlobal('localStorage', {
      getItem: (k: string) => pamiec.get(k) ?? null,
      setItem: (k: string, v: string) => void pamiec.set(k, v),
      removeItem: (k: string) => void pamiec.delete(k),
    });
    vi.stubGlobal('fetch', async (url: string, init: RequestInit) => {
      const r = odpowiedz();
      wyslane.push({ url, body: init.body ? JSON.parse(String(init.body)) : undefined });
      return r;
    });
  });
  afterEach(() => vi.unstubAllGlobals());

  it('łączy kolejne zmiany ustawień i nie gubi pól', () => {
    const ops = dolacz([op('1', 'PATCH', '/settings', { a: 1, b: 1 })], op('2', 'PATCH', '/settings', { b: 2 }));
    expect(ops).toEqual([op('2', 'PATCH', '/settings', { a: 1, b: 2 })]);
  });

  it('nie łączy zmian po usunięciu i ponownym dodaniu', () => {
    const start = [op('1', 'POST', '/sales', { id: 'x' }), op('2', 'DELETE', '/sales/x')];
    expect(dolacz(start, op('3', 'PUT', '/sales/x', {}))).toHaveLength(3);
    expect(dolacz(start, op('3', 'POST', '/sales', { id: 'y' }))).toHaveLength(3);
  });

  it('zostawia zmianę przy braku serwera i wysyła ją później', async () => {
    let polaczono: boolean | null = null;
    skonfigurujKolejke({ naOdrzucenie: () => {}, naStan: (p) => { polaczono = p; } });
    odpowiedz = () => { throw new TypeError('offline'); };
    zlec('PATCH', '/settings', { ksefToken: 'T' }, 60000);
    expect(await oproznij()).toBe(false);
    expect(polaczono).toBe(false);
    expect(oczekujace()).toBe(1);
    expect(pamiec.get('frank-kolejka')).toContain('ksefToken');
    odpowiedz = () => new Response(null, { status: 204 });
    expect(await oproznij()).toBe(true);
    expect(oczekujace()).toBe(0);
    expect(wyslane).toEqual([{ url: '/api/settings', body: { ksefToken: 'T' } }]);
  });

  it('błąd 500 ponawia, a 400 zgłasza i idzie dalej', async () => {
    const odrzucone: string[] = [];
    skonfigurujKolejke({ naOdrzucenie: (o) => odrzucone.push(o.sciezka), naStan: () => {} });
    odpowiedz = () => new Response('', { status: 500 });
    zlec('PUT', '/sales/1', {}, 60000);
    expect(await oproznij()).toBe(false);
    expect(oczekujace()).toBe(1);
    odpowiedz = () => new Response('{"message":"zle"}', { status: 400 });
    expect(await oproznij()).toBe(true);
    expect(odrzucone).toEqual(['/sales/1']);
  });
});

describe('przenoszenie danych z przeglądarki', () => {
  it('scala obiekty i listy bez nadpisywania serwera', () => {
    expect(polacz({ a: true }, { a: false, b: true })).toEqual({ a: true, b: true });
    expect(polacz([{ id: '1' }], [{ id: '1' }, { id: '2' }])).toEqual([{ id: '1' }, { id: '2' }]);
    expect(polacz(undefined, 'logo')).toBe('logo');
    expect(polacz('serwer', 'lokalnie')).toBe('serwer');
  });
});

describe('KSeF: co czeka na wysłanie', () => {
  const f = (p: Partial<SalesInvoice>): SalesInvoice => ({ status: 'wystawiona', dataWystawienia: '2026-05-05', ...p }) as SalesInvoice;
  it('rozpoznaje prawdziwy numer KSeF', () => {
    expect(maNumerKsef({ ksefId: '5265877635-20250826-0100001AF629-AF' })).toBe(true);
    expect(maNumerKsef({ ksefId: '20261005-EE-1234567890-ABCDEF1234-01' })).toBe(false);
  });
  it('pomija wysłane, proformy i stare opłacone', () => {
    expect(doWyslaniaKsef(f({}))).toBe(true);
    expect(doWyslaniaKsef(f({ status: 'oplacona' }))).toBe(true);
    expect(doWyslaniaKsef(f({ status: 'oplacona', dataWystawienia: '2026-02-01' }))).toBe(false);
    expect(doWyslaniaKsef(f({ status: 'w_ksef' }))).toBe(false);
    expect(doWyslaniaKsef(f({ rodzaj: 'proforma' }))).toBe(false);
    expect(doWyslaniaKsef(f({ ksefId: '5265877635-20250826-0100001AF629-AF' }))).toBe(false);
  });
});

describe('deklaracje', () => {
  const w = (p: Partial<Wysylka>): Wysylka => ({
    id: 'x', typ: 'jpk', formularz: 'JPK_V7K', okres: '2026-10', celZlozenia: 1, status: 'przyjeta',
    zrodlo: 'frank', dataWyslania: '2026-11-20T10:00:00', maUpo: false, maXml: false, ...p,
  });
  it('termin przechodzi na dzień roboczy', () => {
    expect(terminDeklaracji('jpk', '2026-11')).toBe('2026-12-28');
    expect(terminDeklaracji('zus', '2026-11')).toBe('2026-12-21');
    expect(terminDeklaracji('jpk', '2026-12')).toBe('2027-01-25');
  });
  it('odróżnia do wysłania, brak wpisu i trwający okres', () => {
    const stan = (okres: string, dzis: string) => deklaracja('jpk', 'JPK_V7K', okres, [w({})], dzis).stan;
    expect(stan('2026-10', '2026-12-28')).toBe('przyjeta');
    expect(stan('2026-11', '2026-12-28')).toBe('do_wyslania');
    expect(stan('2026-11', '2026-12-29')).toBe('niepotwierdzona');
    expect(stan('2026-12', '2026-12-28')).toBe('przyszla');
  });
  it('odrzucona korekta nie zasłania przyjętej deklaracji', () => {
    const lista = [w({ id: 'k', status: 'odrzucona', celZlozenia: 2, dataWyslania: '2026-12-01T10:00:00' }), w({})];
    expect(deklaracja('jpk', 'JPK_V7K', '2026-10', lista, '2026-12-28').stan).toBe('przyjeta');
  });
  it('historia z iFirma zamyka okres i dodaje lata do wyboru', () => {
    const lista = [w({ okres: '2026-11', zrodlo: 'ifirma', dataWyslania: '2026-12-19' }), w({ id: 'v', okres: '2018-04', zrodlo: 'ifirma' }), w({ id: 'f', typ: 'ksef', okres: '2017-01' })];
    const d = deklaracja('jpk', 'JPK_V7K', '2026-11', lista, '2026-12-28');
    expect(d.stan).toBe('przyjeta');
    expect(opisZrodla(d.wpis!)).toBe('z iFirma');
    expect(lataDeklaracji([2026], lista)).toEqual([2026, 2018]);
  });
  it('bez VAT zostaje tylko ZUS', () => {
    const [d] = deklaracjeMiesiecy(['2026-10'], [], { vatowiec: false, okresVat: 'miesieczny' }, '2026-12-28');
    expect(d.jpk).toBeUndefined();
    expect(d.zus.formularz).toBe('ZUS DRA');
  });
});
