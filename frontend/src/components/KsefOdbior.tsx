import { useState, type JSX } from 'react';
import { addCost, uid, useStore } from '../lib/store.js';
import type { CostInvoice } from '../../src-shared/tax/types.js';
import { api, bladApi, type KsefMeta } from '../lib/api.js';
import { addDaysISO, fmtWaluta, formatDataPL, todayISO } from '../lib/format.js';
import { kosztZKsef, useKsef } from '../lib/ksef.js';
import { dzienPoprzedniRoboczy, pobierzKurs } from '../lib/nbp.js';
import { Badge, Field } from './ui.js';

function cyfry(v: string | null | undefined): string {
  return (v ?? '').replace(/\D/g, '');
}

export function znajdzKoszt(costs: CostInvoice[], f: KsefMeta): CostInvoice | undefined {
  return costs.find((c) => c.ksefId === f.ksefNumber)
    ?? costs.find((c) => c.numer.trim().toLowerCase() === f.invoiceNumber.trim().toLowerCase()
      && (!cyfry(c.nipWystawcy) || !cyfry(f.seller?.nip) || cyfry(c.nipWystawcy) === cyfry(f.seller?.nip)));
}

/** Odbiór faktur zakupowych z KSeF 2.0 + import jako koszty. */
export function KsefOdbior(): JSX.Element {
  const { costs } = useStore();
  const { metoda } = useKsef();
  const [od, setOd] = useState(() => addDaysISO(todayISO(), -30));
  const [doDnia, setDoDnia] = useState(todayISO);
  const [faktury, setFaktury] = useState<KsefMeta[] | null>(null);
  const [info, setInfo] = useState('');
  const [ladowanie, setLadowanie] = useState(false);
  const [ksiegowana, setKsiegowana] = useState<string | null>(null);

  async function pobierz(): Promise<void> {
    setLadowanie(true);
    setInfo('');
    try {
      const r = await api.ksef.odbior(od, doDnia);
      const lista = r.wynik.invoices ?? [];
      setFaktury(lista);
      const dopisek = r.wynik.hasMore ? ' (to nie wszystkie — zawęź zakres dat)' : '';
      setInfo(lista.length > 0 ? `Znaleziono faktur: ${lista.length}${dopisek}.` : 'Brak faktur w wybranym okresie.');
    } catch (e) {
      setInfo(`Nie udało się pobrać faktur: ${bladApi(e)}`);
    } finally {
      setLadowanie(false);
    }
  }

  async function importuj(f: KsefMeta): Promise<void> {
    if (znajdzKoszt(costs, f)) {
      setInfo(`Faktura ${f.invoiceNumber} jest już zaksięgowana — pominięto duplikat.`);
      return;
    }
    const waluta = (f.currency || 'PLN').toUpperCase();
    let kurs = 1;
    let opisKursu = '';
    if (waluta !== 'PLN') {
      setKsiegowana(f.ksefNumber);
      try {
        const k = await pobierzKurs(waluta, dzienPoprzedniRoboczy(f.issueDate));
        if (k.zrodlo === 'fallback') throw new Error('NBP nie odpowiada');
        kurs = k.kurs;
        opisKursu = ` Przeliczono z ${waluta} po kursie NBP ${String(k.kurs).replace('.', ',')} z ${formatDataPL(k.data)}.`;
      } catch {
        setInfo(`Nie zaksięgowano ${f.invoiceNumber}: brak kursu NBP dla ${waluta}. Spróbuj później albo dodaj koszt ręcznie w złotych.`);
        return;
      } finally {
        setKsiegowana(null);
      }
    }
    addCost({ id: uid('cost'), ...kosztZKsef(f, kurs) });
    setInfo(`Zaksięgowano ${f.invoiceNumber} jako koszt.${opisKursu} Zweryfikuj stawkę VAT z treścią faktury w KSeF.`);
  }

  return (
    <div className="card span-all">
      <h3>Odbiór faktur z KSeF</h3>
      <p className="muted">
        Faktury zakupowe wystawione na Twój NIP trafiają do KSeF — pobierz je i zaksięguj jednym klikiem.
      </p>
      <div className="row">
        <Field label="Od"><input type="date" value={od} max={doDnia} onChange={(e) => setOd(e.target.value)} /></Field>
        <Field label="Do"><input type="date" value={doDnia} min={od} max={todayISO()} onChange={(e) => setDoDnia(e.target.value)} /></Field>
        <button className="btn" style={{ alignSelf: 'end' }} disabled={ladowanie || !metoda || !od || !doDnia} onClick={() => void pobierz()}>
          {ladowanie ? 'Pobieranie…' : 'Pobierz faktury z KSeF'}
        </button>
      </div>
      {faktury && (
        <div className="table-wrap" style={{ marginTop: 12 }}>
          <table>
            <thead>
              <tr><th>Faktura</th><th>Wystawca</th><th className="num">Brutto</th><th /></tr>
            </thead>
            <tbody>
              {faktury.length === 0 && (
                <tr><td colSpan={4} className="muted">Brak faktur w wybranym okresie.</td></tr>
              )}
              {faktury.map((f) => (
                <tr key={f.ksefNumber}>
                  <td className="lamliwe">
                    <b>{f.invoiceNumber}</b>
                    <span className="sub">{formatDataPL(f.issueDate ?? '')}</span>
                    <span className="sub">{f.ksefNumber}</span>
                  </td>
                  <td>{f.seller?.name ?? '—'}<span className="sub">NIP {f.seller?.nip ?? '?'}</span></td>
                  <td className="num">{fmtWaluta(Number(f.grossAmount ?? 0), f.currency?.toUpperCase())}</td>
                  <td className="actions">
                    {znajdzKoszt(costs, f) ? <Badge tone="green">zaksięgowana</Badge> : (
                      <button className="btn ghost small" disabled={ksiegowana !== null} onClick={() => void importuj(f)}>
                        {ksiegowana === f.ksefNumber ? 'Księgowanie…' : 'Zaksięguj'}
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {info && <p className="muted" style={{ marginTop: 8 }}>{info}</p>}
    </div>
  );
}
