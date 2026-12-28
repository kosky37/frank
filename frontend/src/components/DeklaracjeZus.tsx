import { useEffect, useMemo, useState, type JSX } from 'react';
import { aggregateMonth } from '../../src-shared/tax/pit.js';
import type { CostInvoice, SalesInvoice, TaxpayerSettings } from '../../src-shared/tax/types.js';
import { zusKodTytulu, zusMiesieczny } from '../../src-shared/tax/zus.js';
import { round2 } from '../../src-shared/tax/vat.js';
import { useStore } from '../lib/store.js';
import { api, bladApi, type ZusPropozycja } from '../lib/api.js';
import { odswiezWysylki, useWysylki, wybierzWpis } from '../lib/deklaracje.js';
import { pobierzPlik as download } from '../lib/http.js';
import { useMagazyn, zapiszMagazyn } from '../lib/magazyn.js';
import { fmtMoney, monthLabel, todayISO } from '../lib/format.js';
import { rozliczenieRoku, type MiesiacRoku } from '../../src-shared/tax/rok.js';
import { StawkiNieogloszone } from './StawkiNieogloszone.js';
import { Badge } from './ui.js';

type Korekty = Record<string, { spoleczne: number; zdrowotna: number; fp: number }>;
const BRAK_KOREKT: Korekty = {};

/** Deklaracje ZUS: miesięczne DRA z eksportem KEDU 5.7 do Płatnika/ePłatnika. */
export function DeklaracjeZus({
  miesiace,
  sales,
  costs,
  settings,
}: {
  miesiace: string[];
  sales: SalesInvoice[];
  costs: CostInvoice[];
  settings: TaxpayerSettings;
}): JSX.Element {
  const wysylki = useWysylki();
  const korekty = useMagazyn('frank-korekta-dra', BRAK_KOREKT);
  const [eksportMiesiac, setEksportMiesiac] = useState<string | null>(null);

  const wiersze = useMemo(() => {
    // zdrowotna od dochodu z POPRZEDNIEGO miesiąca (art. 81 ust. 2) — z rozliczenia roku
    const zLedgera = new Map<string, MiesiacRoku>();
    for (const rok of new Set(miesiace.map((m) => Number(m.slice(0, 4))))) {
      for (const m of rozliczenieRoku(rok, sales, costs, settings, todayISO()).miesiace) zLedgera.set(m.miesiac, m);
    }
    return miesiace.map((m) => {
        const l = zLedgera.get(m);
        const sums = l?.sums ?? aggregateMonth(m, sales, costs, settings);
        const wyliczony = l ? l.zus : zusMiesieczny(settings, 0, sums.przychodNetto, m);
        // ręczna korekta deklaracji (np. dobrowolne chorobowe, zaokrąglenia Płatnika)
        const k = korekty[m];
        const zus = k ? { ...wyliczony, spoleczne: k.spoleczne, zdrowotna: k.zdrowotna, fp: k.fp, razem: k.spoleczne + k.zdrowotna + k.fp } : wyliczony;
        return { miesiac: m, sums, zus, poKorekcie: !!k };
      });
  }, [miesiace, sales, costs, settings, korekty]);

  function zapiszKorekte(m: string, pole: 'spoleczne' | 'zdrowotna' | 'fp', wartosc: number): void {
    const w = wiersze.find((x) => x.miesiac === m);
    if (!w) return;
    const next = {
      ...korekty,
      [m]: { spoleczne: w.zus.spoleczne, zdrowotna: w.zus.zdrowotna, fp: w.zus.fp, [pole]: wartosc },
    };
    zapiszMagazyn('frank-korekta-dra', next);
  }

  function resetKorekty(m: string): void {
    const next = { ...korekty };
    delete next[m];
    zapiszMagazyn('frank-korekta-dra', next);
  }

  return (
    <div className="card">
      <h3>Deklaracje ZUS (DRA)</h3>
      <p className="muted">
        Termin: do 20. następnego miesiąca, jednym przelewem na NRS. ZUS nie udostępnia API
        do wysyłki — aplikacja generuje plik <b>KEDU 5.7</b>, który importujesz w Płatniku
        (Dokumenty wprowadzone → Importuj dokumenty) albo w ePłatniku (Import KEDU),
        tam podpisujesz Profilem Zaufanym i wysyłasz.
      </p>
      {[...new Set(miesiace.map((m) => Number(m.slice(0, 4))))].map((rok) => <StawkiNieogloszone key={rok} rok={rok} settings={settings} />)}
      <div className="table-wrap">
        <table>
          <thead>
            <tr>
              <th>Miesiąc</th><th className="num">Społeczne</th><th className="num">Zdrowotna</th>
              <th className="num">FP</th><th className="num">Razem</th><th>Status</th><th />
            </tr>
          </thead>
          <tbody>
            {wiersze.map((w) => {
              const wpis = wybierzWpis(wysylki, 'zus', w.miesiac);
              const wakacje = settings.wakacjeSkladkoweMiesiac === w.miesiac;
              const num = (v: number, pole: 'spoleczne' | 'zdrowotna' | 'fp'): JSX.Element => (
                <input
                  type="number" min={0} step="any" value={v}
                  style={{ width: 92, textAlign: 'right' }}
                  onChange={(e) => zapiszKorekte(w.miesiac, pole, Number(e.target.value))}
                />
              );
              return (
                <tr key={w.miesiac}>
                  <td>
                    {monthLabel(w.miesiac)}
                    {wakacje && <span className="badge blue">wakacje</span>}
                    {w.poKorekcie && <span className="badge amber">korekta</span>}
                  </td>
                  <td className="num">{num(w.zus.spoleczne, 'spoleczne')}</td>
                  <td className="num">{num(w.zus.zdrowotna, 'zdrowotna')}</td>
                  <td className="num">{num(w.zus.fp, 'fp')}</td>
                  <td className="num">
                    <b>{fmtMoney(w.zus.razem)}</b>
                    {'zdrowotnaRoczna' in w.zus && !w.poKorekcie && w.zus.zdrowotnaRoczna > 0 && (
                      <span className="sub">w tym roczna dopłata zdrowotnej {fmtMoney(w.zus.zdrowotnaRoczna)}</span>
                    )}
                  </td>
                  <td>
                    {!wpis ? <Badge>do przygotowania</Badge> : wpis.status === 'przygotowana' ? <Badge tone="amber">plik pobrany</Badge> : <Badge tone="green">wysłana</Badge>}
                  </td>
                  <td style={{ whiteSpace: 'nowrap' }}>
                    {w.poKorekcie && (
                      <button className="btn ghost small" onClick={() => resetKorekty(w.miesiac)}>
                        Cofnij
                      </button>
                    )}{' '}
                    <button
                      className="btn ghost small"
                      onClick={() => setEksportMiesiac(w.miesiac)}
                    >
                      Przygotuj plik
                    </button>
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>
      {eksportMiesiac && (
        <KeduEksport
          miesiac={eksportMiesiac}
          settings={settings}
          korekta={korekty[eksportMiesiac] ?? null}
          onZamknij={() => setEksportMiesiac(null)}
        />
      )}
      <p className="muted" style={{ marginBottom: 0 }}>
        Po wysłaniu w ePłatniku oznacz deklarację jako wysłaną w zakładce <a href="#/deklaracje">Deklaracje</a>.
      </p>
    </div>
  );
}

function PoleNum({ label, value, onChange }: { label: string; value: number; onChange: (v: number) => void }): JSX.Element {
  return (
    <label className="inline" style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
      <span className="muted">{label}</span>
      <input type="number" min={0} step="any" value={value} onChange={(e) => onChange(Number(e.target.value))} style={{ width: 130 }} />
    </label>
  );
}

/** Panel eksportu KEDU dla miesiąca: propozycja z backendu → edycja → pobranie pliku. */
function KeduEksport({ miesiac, settings, korekta, onZamknij }: {
  miesiac: string;
  settings: TaxpayerSettings;
  korekta: { spoleczne: number; zdrowotna: number; fp: number } | null;
  onZamknij: () => void;
}): JSX.Element {
  const [prop, setProp] = useState<ZusPropozycja | null>(null);
  const [laduje, setLaduje] = useState(true);
  const [blad, setBlad] = useState('');
  const [imie, setImie] = useState(settings.wlascicielImie ?? '');
  const [nazwisko, setNazwisko] = useState(settings.wlascicielNazwisko ?? '');
  const [pesel, setPesel] = useState('');
  const [chorobowePlatne, setChorobowePlatne] = useState(false);
  const [info, setInfo] = useState('');

  useEffect(() => {
    let aktywny = true;
    setLaduje(true);
    setBlad('');
    api.zus.keduPropozycja(miesiac)
      .then((p) => {
        if (!aktywny) return;
        // lokalna korekta z tabeli (zdrowotna/FP) ma pierwszeństwo nad propozycją
        if (korekta) {
          p = { ...p, zdrowotna: korekta.zdrowotna, fp: p.wakacje ? 0 : korekta.fp };
        }
        setProp({ ...p });
        setLaduje(false);
      })
      .catch((e: unknown) => { if (aktywny) { setBlad(bladApi(e)); setLaduje(false); } });
    return () => { aktywny = false; };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [miesiac]);

  function set<K extends keyof ZusPropozycja>(k: K, v: ZusPropozycja[K]): void {
    setProp((p) => (p ? { ...p, [k]: v } : p));
  }

  async function pobierz(): Promise<void> {
    if (!prop) return;
    setInfo('Budowanie KEDU…');
    try {
      const r = await api.zus.kedu({
        miesiac,
        emerytalne: prop.emerytalne,
        rentowe: prop.rentowe,
        chorobowe: prop.chorobowe,
        wypadkowe: prop.wypadkowe,
        zdrowotna: prop.zdrowotna,
        fp: prop.fp,
        podstawaEmerytalnaRentowa: prop.podstawaEmerytalnaRentowa,
        podstawaChorobowa: prop.podstawaChorobowa,
        podstawaWypadkowa: prop.podstawaWypadkowa,
        podstawaZdrowotna: prop.podstawaZdrowotna,
        stopaWypadkowa: prop.stopaWypadkowa,
        kodTytulu: prop.kodTytulu,
        imie: imie || undefined,
        nazwisko: nazwisko || undefined,
        pesel: pesel.trim() || undefined,
        dochodPoprzedniMiesiac: prop.dochodPoprzedniMiesiac,
        przychodYtd: prop.przychodYtd,
        roczne: prop.roczne ?? undefined,
        chorobowePlatne: prop.wakacje && chorobowePlatne,
      });
      download(`KEDU-DRA${prop.wakacje ? '-RCA' : ''}-${miesiac}.xml`, r.xml);
      void odswiezWysylki().catch(() => undefined);
      setInfo(
        r.walidacja.ok
          ? 'KEDU zgodne ze schematem ZUS 5.7. Zaimportuj w Płatniku/ePłatniku, podpisz Profilem Zaufanym i wyślij.'
          : `Uwaga walidacji: ${r.walidacja.bledy.slice(0, 3).join('; ')} — sprawdź w Płatniku po imporcie.`,
      );
    } catch (e) {
      setInfo(`Błąd: ${bladApi(e)}`);
    }
  }

  if (laduje) return <p className="muted" style={{ marginTop: 8 }}>Liczenie propozycji DRA…</p>;
  if (blad) return <p className="warn" style={{ marginTop: 8 }}>Brak propozycji: {blad} <button className="btn ghost small" onClick={onZamknij}>Zamknij</button></p>;
  if (!prop) return <></>;
  const { wakacje } = prop;
  const roczne = wakacje ? null : prop.roczne;
  const wRca = wakacje ? 'wymagane w RCA' : 'blok II, opcjonalnie';
  const ryczalt = settings.formaOpodatkowania === 'ryczalt';

  return (
    <div style={{ marginTop: 12, borderTop: '1px solid var(--border)', paddingTop: 12 }}>
      <h4>Eksport KEDU — {monthLabel(miesiac)}</h4>
      <p className="muted">{prop.uwaga}</p>
      <div className="row" style={{ flexWrap: 'wrap', gap: 8 }}>
        <PoleNum label="Emerytalne" value={prop.emerytalne} onChange={(v) => set('emerytalne', v)} />
        <PoleNum label="Rentowe" value={prop.rentowe} onChange={(v) => set('rentowe', v)} />
        <PoleNum label="Chorobowe" value={prop.chorobowe} onChange={(v) => set('chorobowe', v)} />
        <PoleNum label="Wypadkowe" value={prop.wypadkowe} onChange={(v) => set('wypadkowe', v)} />
        <PoleNum label="Zdrowotna" value={prop.zdrowotna} onChange={(v) => set('zdrowotna', v)} />
        {!wakacje && <PoleNum label="FP/FS" value={prop.fp} onChange={(v) => set('fp', v)} />}
      </div>
      {wakacje && (
        <>
          {prop.chorobowe > 0 && (
            <label className="inline" style={{ marginTop: 8 }}>
              <input type="checkbox" checked={chorobowePlatne} onChange={(e) => setChorobowePlatne(e.target.checked)} />
              {' '}Zwolnienie nie obejmuje chorobowego (brak ubezpieczenia chorobowego w miesiącu przed złożeniem wniosku)
            </label>
          )}
          <p style={{ marginTop: 8 }}>
            Do zapłaty: <b>{fmtMoney(round2(prop.zdrowotna + (chorobowePlatne ? prop.chorobowe : 0)))}</b>
            <span className="muted"> · z budżetu: {fmtMoney(round2(prop.emerytalne + prop.rentowe + prop.wypadkowe + (chorobowePlatne ? 0 : prop.chorobowe)))}</span>
          </p>
        </>
      )}
      <div className="row" style={{ flexWrap: 'wrap', gap: 8, marginTop: 8 }}>
        <PoleNum label="Podstawa em./rent." value={prop.podstawaEmerytalnaRentowa} onChange={(v) => set('podstawaEmerytalnaRentowa', v)} />
        <PoleNum label="Podstawa chorob." value={prop.podstawaChorobowa} onChange={(v) => set('podstawaChorobowa', v)} />
        <PoleNum label="Podstawa wypadk." value={prop.podstawaWypadkowa} onChange={(v) => set('podstawaWypadkowa', v)} />
        <PoleNum label="Podstawa zdrowotna" value={prop.podstawaZdrowotna} onChange={(v) => set('podstawaZdrowotna', v)} />
        <PoleNum label="Stopa wypadkowa %" value={prop.stopaWypadkowa} onChange={(v) => set('stopaWypadkowa', v)} />
      </div>
      <div className="row" style={{ flexWrap: 'wrap', gap: 8, marginTop: 8 }}>
        <label className="inline" style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
          <span className="muted">Kod tytułu (domyślnie {settings.zusKodTytulu ?? zusKodTytulu(settings.zusSchemat)})</span>
          <input value={prop.kodTytulu} onChange={(e) => set('kodTytulu', e.target.value)} style={{ width: 130 }} />
        </label>
        <label className="inline" style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
          <span className="muted">Imię ({wRca})</span>
          <input value={imie} onChange={(e) => setImie(e.target.value)} style={{ width: 150 }} />
        </label>
        <label className="inline" style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
          <span className="muted">Nazwisko ({wRca})</span>
          <input value={nazwisko} onChange={(e) => setNazwisko(e.target.value)} style={{ width: 150 }} />
        </label>
        <label className="inline" style={{ display: 'flex', flexDirection: 'column', gap: 2 }}>
          <span className="muted">PESEL ({wakacje ? 'wymagany w RCA' : 'opcjonalnie'}; zapisze się w kopii pliku w Deklaracjach)</span>
          <input value={pesel} onChange={(e) => setPesel(e.target.value)} inputMode="numeric" autoComplete="off" style={{ width: 150 }} />
        </label>
        <PoleNum label="Dochód poprz. mies." value={prop.dochodPoprzedniMiesiac} onChange={(v) => set('dochodPoprzedniMiesiac', v)} />
        <PoleNum label="Przychód od stycznia po składkach" value={prop.przychodYtd} onChange={(v) => set('przychodYtd', v)} />
      </div>
      {roczne && (
        <div className="row" style={{ flexWrap: 'wrap', gap: 8, marginTop: 8 }}>
          <PoleNum label={`${ryczalt ? 'Przychód' : 'Dochód'} za ${roczne.rok} po składkach`} value={roczne.kwota} onChange={(v) => set('roczne', { ...roczne, kwota: v })} />
          <PoleNum label="Roczna podstawa" value={roczne.podstawa} onChange={(v) => set('roczne', { ...roczne, podstawa: v })} />
          <PoleNum label="Roczna składka" value={roczne.skladka} onChange={(v) => set('roczne', { ...roczne, skladka: v })} />
          <PoleNum label="Suma składek z DRA" value={roczne.sumaNaleznych} onChange={(v) => set('roczne', { ...roczne, sumaNaleznych: v })} />
          <span className="muted">
            {roczne.skladka >= roczne.sumaNaleznych ? 'Dopłata' : 'Do zwrotu'}: <b>{fmtMoney(Math.abs(round2(roczne.skladka - roczne.sumaNaleznych)))}</b>
          </span>
        </div>
      )}
      <div className="row" style={{ marginTop: 10 }}>
        <button className="btn" onClick={() => void pobierz()}>Pobierz KEDU</button>
        <button className="btn ghost" onClick={onZamknij}>Zamknij</button>
      </div>
      {info && <p className="muted" style={{ marginTop: 8 }}>{info}</p>}
      <ol className="muted" style={{ paddingLeft: 18, marginTop: 8 }}>
        <li>Płatnik: Dokumenty wprowadzone → Narzędzia → Importuj dokumenty → wskaż plik.</li>
        <li>ePłatnik (do 100 ubezpieczonych): Dokumenty ubezpieczeniowe → Import KEDU.</li>
        <li>Sprawdź kwoty, podpisz Profilem Zaufanym (bezpłatnie) i wyślij do 20. dnia miesiąca.</li>
      </ol>
    </div>
  );
}

export function useDeklaracjeZusData(): { miesiace: string[] } {
  const { sales, costs } = useStore();
  const miesiace = useMemo(() => {
    const s = new Set<string>();
    sales.forEach((x) => s.add(x.dataSprzedazy.slice(0, 7)));
    costs.forEach((x) => s.add(x.dataKsiegowania.slice(0, 7)));
    return [...s].sort();
  }, [sales, costs]);
  return { miesiace };
}
