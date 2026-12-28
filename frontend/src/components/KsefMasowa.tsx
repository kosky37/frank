import { useState, type JSX } from 'react';
import type { SalesInvoice } from '../../src-shared/tax/types.js';
import { api, bladApi } from '../lib/api.js';
import { odswiezWysylki } from '../lib/deklaracje.js';
import { doWyslaniaKsef, useKsef } from '../lib/ksef.js';
import { monthLabel } from '../lib/format.js';
import { pobierzPlik as download } from '../lib/http.js';
import { odswiezStore } from '../lib/store.js';

/** Masowa wysyłka miesiąca do KSeF 2.0 jednym klikiem (prawdziwe FA(3) przez backend). */
export function KsefMasowa({ miesiac, faktury }: { miesiac: string; faktury: SalesInvoice[] }): JSX.Element {
  const { metoda } = useKsef();
  const [busy, setBusy] = useState(false);
  const [log, setLog] = useState<string[] | null>(null);

  const doWyslania = faktury.filter(doWyslaniaKsef);

  async function wyslij(): Promise<void> {
    if (!window.confirm(`Wysłać do KSeF faktury: ${doWyslania.map((f) => f.numer).join(', ')}? Tej operacji nie da się cofnąć.`)) return;
    setBusy(true);
    const lines: string[] = [];
    for (const f of doWyslania) {
      const tryb = f.trybKsef ?? 'online';
      try {
        const w = await api.ksef.wyslij(f.id);
        lines.push(
          `${f.numer}: wysłano${w.ksefNumber ? ` (nr KSeF ${w.ksefNumber})` : ''}${tryb !== 'online' ? ` [${tryb}]` : ''}${w.info && !w.ksefNumber ? ` — ${w.info}` : ''}`,
        );
      } catch (e) {
        lines.push(`${f.numer}: BŁĄD — ${bladApi(e)} `);
      }
    }
    setLog(lines);
    await Promise.all([odswiezStore(), odswiezWysylki()]).catch(() => undefined);
    setBusy(false);
  }

  async function podglad(f: SalesInvoice): Promise<void> {
    try {
      const p = await api.ksef.podglad(f.id);
      download(`FA3-${f.numer.replaceAll('/', '-')}.xml`, p.xml);
      const w = p.walidacja;
      setLog([
        w.ok
          ? `${f.numer}: pobrano FA(3) XML zgodny z XSD MF.`
          : w.pominieta
            ? `${f.numer}: pobrano FA(3); walidacja XSD pominięta (${w.bledy.slice(0, 2).join('; ')}).`
            : `${f.numer}: FA(3) NIEZGODNY z XSD — ${w.bledy.slice(0, 3).join('; ')}`,
      ]);
    } catch (e) {
      setLog([`${f.numer}: BŁĄD podglądu — ${bladApi(e)}`]);
    }
  }

  return (
    <div className="card">
      <h3>Faktury do wysłania — {monthLabel(miesiac)}</h3>
      <p className="muted">
        Faktury trafiają do KSeF od razu i są wiążące. Numery KSeF i UPO znajdziesz w zakładce Deklaracje.
      </p>
      {doWyslania.length === 0 ? (
        <p className="muted">Wszystkie faktury z tego miesiąca są już wysłane albo nie ma czego wysyłać.</p>
      ) : (
        <>
          <p>Czeka: <b>{doWyslania.map((f) => f.numer).join(', ')}</b></p>
          {!metoda && <div className="warn" style={{ marginBottom: 10 }}>Najpierw dodaj certyfikat albo token KSeF.</div>}
          <div className="row">
            <button className="btn" disabled={busy || !metoda} onClick={() => void wyslij()}>
              {busy ? 'Wysyłanie…' : `Wyślij do KSeF (${doWyslania.length})`}
            </button>
            {doWyslania.length === 1 && (
              <button className="btn secondary" disabled={busy} onClick={() => void podglad(doWyslania[0])}>
                Podgląd FA(3) XML
              </button>
            )}
          </div>
        </>
      )}
      {log && (
        <div className="muted" style={{ marginTop: 8 }}>
          {log.map((l) => (
            <div key={l}>{l}</div>
          ))}
        </div>
      )}
    </div>
  );
}
