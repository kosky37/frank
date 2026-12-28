import { useState, type JSX } from 'react';
import { addCost, uid, useStore } from '../lib/store.js';
import type { CostInvoice } from '../../src-shared/tax/types.js';
import { api, bladApi, type KsefMeta } from '../lib/api.js';
import { addDaysISO, fmtMoney, formatDataPL, todayISO } from '../lib/format.js';
import { useKsef } from '../lib/ksef.js';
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

  function importuj(f: KsefMeta): void {
    if (znajdzKoszt(costs, f)) {
      setInfo(`Faktura ${f.invoiceNumber} jest już zaksięgowana — pominięto duplikat.`);
      return;
    }
    const vat = Number(f.vatAmount ?? Number(f.grossAmount ?? 0) - Number(f.netAmount ?? 0));
    addCost({
      id: uid('cost'),
      numer: f.invoiceNumber,
      wystawca: f.seller?.name ?? `NIP ${f.seller?.nip ?? '?'}`,
      nipWystawcy: f.seller?.nip ?? '',
      dataZakupu: (f.issueDate ?? '').slice(0, 10),
      dataKsiegowania: (f.issueDate ?? '').slice(0, 10),
      kategoria: 'uslugi',
      pojazdowy: false,
      uzytkowaniePojazdu: 'mieszany',
      netto: Number(f.netAmount ?? 0),
      stawkaVat: 0.23,
      vatNaliczonyDowolny: Math.round(vat * 100) / 100,
      opis: `Import z KSeF (${f.ksefNumber})`,
      ksefId: f.ksefNumber,
    });
    setInfo(`Zaksięgowano ${f.invoiceNumber} jako koszt. Zweryfikuj stawkę VAT z treścią faktury w KSeF.`);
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
              <tr><th>Numer</th><th>Wystawca</th><th>Data</th><th className="num">Brutto</th><th>Status</th><th /></tr>
            </thead>
            <tbody>
              {faktury.length === 0 && (
                <tr><td colSpan={6} className="muted">Brak faktur w wybranym okresie.</td></tr>
              )}
              {faktury.map((f) => {
                const jest = !!znajdzKoszt(costs, f);
                return (
                  <tr key={f.ksefNumber}>
                    <td><b>{f.invoiceNumber}</b><div className="muted">{f.ksefNumber}</div></td>
                    <td>{f.seller?.name ?? '—'}<div className="muted">NIP {f.seller?.nip ?? '?'}</div></td>
                    <td>{formatDataPL(f.issueDate ?? '')}</td>
                    <td className="num">{fmtMoney(Number(f.grossAmount ?? 0))}</td>
                    <td>{jest ? <Badge tone="green">zaksięgowana</Badge> : <Badge tone="amber">nowa</Badge>}</td>
                    <td className="actions">
                      {!jest && (
                        <button className="btn ghost small" onClick={() => importuj(f)}>
                          Zaksięguj koszt
                        </button>
                      )}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
      {info && <p className="muted" style={{ marginTop: 8 }}>{info}</p>}
    </div>
  );
}
