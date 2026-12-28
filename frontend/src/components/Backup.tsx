import { useCallback, useEffect, useRef, useState, type JSX } from 'react';
import { api, bladApi, type BackupLiczby, type BackupPlik } from '../lib/api.js';
import { odswiezWysylki } from '../lib/deklaracje.js';
import { formatDataPL, todayISO } from '../lib/format.js';
import { pobierzPlik } from '../lib/http.js';
import { odswiezKsef } from '../lib/ksef.js';
import { kosztyCsv, sprzedazCsv } from '../lib/quickwins.js';
import { getStore, odswiezStore } from '../lib/store.js';
import { Badge, Icon, Menu, Modal, toast, type BadgeTone } from './ui.js';

const POWOD: Record<string, { label: string; tone: BadgeTone }> = {
  auto: { label: 'automatyczna', tone: 'gray' },
  reczny: { label: 'ręczna', tone: 'blue' },
  'przed-importem': { label: 'przed importem', tone: 'amber' },
};

function rozmiar(b: number): string {
  return b >= 1048576 ? `${(b / 1048576).toFixed(1).replace('.', ',')} MB` : `${Math.max(1, Math.round(b / 1024))} KB`;
}

function kiedy(data: string): string {
  return `${formatDataPL(data)}, ${data.slice(11, 16)}`;
}

type Zrodlo = { nazwa: string; tresc?: string; liczby?: BackupLiczby };

export function Backup(): JSX.Element {
  const inputRef = useRef<HTMLInputElement>(null);
  const [stan, setStan] = useState<{ katalog: string; pliki: BackupPlik[] } | null>(null);
  const [blad, setBlad] = useState('');
  const [busy, setBusy] = useState(false);
  const [wszystkie, setWszystkie] = useState(false);
  const [doPrzywrocenia, setDoPrzywrocenia] = useState<Zrodlo | null>(null);

  const wczytaj = useCallback(async (): Promise<void> => {
    try {
      setStan(await api.backup.lista());
      setBlad('');
    } catch (e) {
      setBlad(bladApi(e));
    }
  }, []);

  useEffect(() => {
    void wczytaj();
  }, [wczytaj]);

  async function utworz(): Promise<void> {
    setBusy(true);
    try {
      const p = await api.backup.utworz();
      toast(`Zapisano kopię ${p.nazwa}`);
      await wczytaj();
    } catch (e) {
      toast(bladApi(e), 'err');
    } finally {
      setBusy(false);
    }
  }

  async function wybrano(plik: File): Promise<void> {
    setBusy(true);
    try {
      const tresc = await plik.text();
      const liczby = await api.backup.sprawdz(tresc);
      setDoPrzywrocenia({ nazwa: plik.name, tresc, liczby });
    } catch (e) {
      toast(`Nie można użyć pliku ${plik.name}: ${bladApi(e)}`, 'err');
    } finally {
      setBusy(false);
    }
  }

  async function przywroc(z: Zrodlo): Promise<void> {
    setBusy(true);
    try {
      const l = z.tresc !== undefined ? await api.backup.importuj(z.tresc) : await api.backup.przywroc(z.nazwa);
      await Promise.all([odswiezStore(), odswiezWysylki(), odswiezKsef(), wczytaj()]);
      toast(`Przywrócono: ${l.faktury} faktur, ${l.koszty} kosztów, ${l.kontrahenci} kontrahentów`);
      setDoPrzywrocenia(null);
    } catch (e) {
      toast(`Nic nie zmieniono: ${bladApi(e)}`, 'err');
    } finally {
      setBusy(false);
    }
  }

  function pobierz(p: BackupPlik): void {
    const a = document.createElement('a');
    a.href = api.backup.adres(p.nazwa);
    a.download = p.nazwa;
    a.click();
  }

  const ostatnia = stan?.pliki[0];
  const widoczne = stan ? (wszystkie ? stan.pliki : stan.pliki.slice(0, 8)) : [];

  return (
    <>
      <div className="grid-2">
        <div className="card">
          <div className="card-head">
            <div>
              <h3>Kopie zapasowe</h3>
              <p>Zapisują się same: w ciągu 5 minut od zmiany danych i co najmniej raz dziennie.</p>
            </div>
            {ostatnia && <Badge tone="green">działa</Badge>}
          </div>
          <div className="stack">
            {blad && <div className="err-box">{blad}</div>}
            {stan && (
              <dl className="dl">
                <dt>Ostatnia kopia</dt><dd>{ostatnia ? kiedy(ostatnia.data) : 'jeszcze nie powstała'}</dd>
                <dt>Zapisanych plików</dt><dd>{stan.pliki.length}</dd>
                <dt>Folder</dt><dd className="mono" style={{ overflowWrap: 'anywhere' }}>{stan.katalog}</dd>
              </dl>
            )}
            {stan?.katalog.startsWith('/data') && (
              <div className="field-hint">To ścieżka wewnątrz Dockera. Na komputerze pliki są w folderze <span className="mono">data\backups</span> w katalogu Franka.</div>
            )}
            <div className="btn-group">
              <button className="btn" disabled={busy} onClick={() => void utworz()}><Icon name="plus" size={15} /> Utwórz kopię teraz</button>
              <button className="btn secondary" disabled={busy} onClick={() => inputRef.current?.click()}>
                <Icon name="upload" size={15} /> Importuj z pliku…
              </button>
            </div>
            <input
              ref={inputRef}
              type="file"
              accept="application/json,.json"
              hidden
              onChange={(e) => {
                const f = e.target.files?.[0];
                if (f) void wybrano(f);
                e.target.value = '';
              }}
            />
            <div className="warn">
              Plik zawiera wszystkie dane, także token KSeF, certyfikat z kluczem prywatnym i dane osobowe. Nie wysyłaj go nikomu, a jedną kopię trzymaj poza tym komputerem.
            </div>
          </div>
        </div>

        <div className="card">
          <h3>Co jest w kopii</h3>
          <ul className="muted" style={{ paddingLeft: 18, margin: 0, display: 'flex', flexDirection: 'column', gap: 6 }}>
            <li>faktury, koszty ze zdjęciami i kontrahenci,</li>
            <li>ustawienia, dane firmy, token i certyfikat KSeF, klucz GUS,</li>
            <li>historia wysłanych deklaracji z plikami XML i UPO,</li>
            <li>odhaczone płatności, korekty DRA, środki trwałe i przebieg pojazdu.</li>
          </ul>
          <p className="muted">Zostaje 20 ostatnich kopii, jedna z każdego dnia ostatniego miesiąca i jedna z każdego wcześniejszego miesiąca.</p>
          <h4>Eksport do arkusza</h4>
          <div className="btn-group">
            <button className="btn secondary small" onClick={() => pobierzPlik(`frank-faktury-${todayISO()}.csv`, sprzedazCsv(getStore().sales), 'text/csv;charset=utf-8')}>
              Faktury CSV
            </button>
            <button className="btn secondary small" onClick={() => pobierzPlik(`frank-koszty-${todayISO()}.csv`, kosztyCsv(getStore().costs), 'text/csv;charset=utf-8')}>
              Koszty CSV
            </button>
          </div>
        </div>
      </div>

      {stan && stan.pliki.length > 0 && (
        <div className="card">
          <h3>Zapisane kopie</h3>
          <div className="table-wrap">
            <table>
              <thead><tr><th>Data eksportu</th><th>Rodzaj</th><th className="num">Rozmiar</th><th /></tr></thead>
              <tbody>
                {widoczne.map((p) => (
                  <tr key={p.nazwa}>
                    <td><b>{kiedy(p.data)}</b><span className="sub mono" style={{ overflowWrap: 'anywhere' }}>{p.nazwa}</span></td>
                    <td><Badge tone={POWOD[p.powod]?.tone}>{POWOD[p.powod]?.label ?? p.powod}</Badge></td>
                    <td className="num">{rozmiar(p.rozmiar)}</td>
                    <td className="actions">
                      <Menu
                        label=""
                        items={[
                          { label: 'Pobierz plik', icon: 'download', onClick: () => pobierz(p) },
                          { label: 'Przywróć tę kopię…', icon: 'undo', onClick: () => setDoPrzywrocenia({ nazwa: p.nazwa }) },
                        ]}
                      />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {stan.pliki.length > 8 && (
            <button className="btn ghost small" style={{ marginTop: 10 }} onClick={() => setWszystkie(!wszystkie)}>
              {wszystkie ? 'Pokaż ostatnie' : `Pokaż wszystkie (${stan.pliki.length})`}
            </button>
          )}
        </div>
      )}

      {doPrzywrocenia && (
        <Modal
          title="Przywrócić dane z kopii?"
          onClose={() => !busy && setDoPrzywrocenia(null)}
          foot={
            <>
              <button className="btn secondary" disabled={busy} onClick={() => setDoPrzywrocenia(null)}>Anuluj</button>
              <button className="btn danger" disabled={busy} onClick={() => void przywroc(doPrzywrocenia)}>
                {busy ? 'Przywracanie…' : 'Zastąp obecne dane'}
              </button>
            </>
          }
        >
          <div className="stack">
            <div className="mono" style={{ overflowWrap: 'anywhere' }}>{doPrzywrocenia.nazwa}</div>
            {doPrzywrocenia.liczby && (
              <dl className="dl">
                <dt>Faktury</dt><dd>{doPrzywrocenia.liczby.faktury}</dd>
                <dt>Koszty</dt><dd>{doPrzywrocenia.liczby.koszty}</dd>
                <dt>Kontrahenci</dt><dd>{doPrzywrocenia.liczby.kontrahenci}</dd>
                <dt>Wysyłki do urzędów</dt><dd>{doPrzywrocenia.liczby.wysylki}</dd>
                <dt>Token KSeF</dt><dd>{doPrzywrocenia.liczby.tokenKsef ? 'jest w kopii' : 'brak — zostanie obecny'}</dd>
                <dt>Certyfikat KSeF</dt><dd>{doPrzywrocenia.liczby.certyfikatKsef ? 'jest w kopii' : 'brak — zostanie obecny'}</dd>
              </dl>
            )}
            <div className="warn">Obecne dane zostaną zastąpione. Tuż przed tym Frank zapisze ich kopię, więc zmianę da się cofnąć.</div>
          </div>
        </Modal>
      )}
    </>
  );
}
