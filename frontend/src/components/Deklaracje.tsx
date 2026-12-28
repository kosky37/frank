import { useEffect, useMemo, useState, type JSX } from 'react';
import { api, bladApi, type StatusWysylki, type TypWysylki, type Wysylka, type WysylkaReczna } from '../lib/api.js';
import {
  czyZalatwiona, deklaracja, deklaracjeMiesiecy, formularzPit, lataDeklaracji, odswiezWysylki, opisZrodla, useWysylki,
  type Deklaracja, type StanDeklaracji,
} from '../lib/deklaracje.js';
import { fmtMoney, formatDataPL, monthLabel, todayISO } from '../lib/format.js';
import { OD_KSEF, wKsef } from '../lib/ksef.js';
import { useRozliczenie } from '../lib/rozliczenie.js';
import { navigate } from '../lib/router.js';
import { dostepneLata, odswiezStore, ustawRok, useRok, useStore } from '../lib/store.js';
import { Badge, Empty, Field, Icon, Menu, Modal, Pills, toast, type BadgeTone, type MenuItem } from './ui.js';

const STAN: Record<StanDeklaracji, { label: string; tone: BadgeTone; opis: string }> = {
  przyjeta: { label: 'Przyjęta', tone: 'green', opis: 'Urząd potwierdził przyjęcie.' },
  wyslana: { label: 'Wysłana', tone: 'green', opis: 'Wysłana, bez urzędowego potwierdzenia we Franku.' },
  odrzucona: { label: 'Odrzucona', tone: 'red', opis: 'Urząd odrzucił dokument — popraw i wyślij ponownie.' },
  przygotowana: { label: 'Plik gotowy', tone: 'amber', opis: 'Plik pobrany, ale wysyłka nie jest potwierdzona.' },
  do_wyslania: { label: 'Do wysłania', tone: 'blue', opis: 'Termin jeszcze nie minął.' },
  niepotwierdzona: { label: 'Brak wpisu', tone: 'amber', opis: 'Termin minął, a Frank nie zna tej wysyłki.' },
  przyszla: { label: 'Okres trwa', tone: 'gray', opis: 'Okres jeszcze się nie skończył.' },
};

const STATUS_WYSYLKI: Record<StatusWysylki, { label: string; tone: BadgeTone }> = {
  przyjeta: { label: 'Przyjęta', tone: 'green' },
  wyslana: { label: 'Wysłana', tone: 'green' },
  odrzucona: { label: 'Odrzucona', tone: 'red' },
  przygotowana: { label: 'Plik gotowy', tone: 'amber' },
};

type Filtr = 'wszystkie' | TypWysylki;

export function okresLabel(okres: string): string {
  return okres.length === 4 ? `rok ${okres}` : monthLabel(okres);
}

function wTrakcie(w: Wysylka): boolean {
  return w.status === 'wyslana' && w.zrodlo === 'frank' && (w.typ === 'jpk' || w.typ === 'ksef' || (w.typ === 'pit' && w.kodStatusu != null)) && !!w.numerReferencyjny;
}

function dzienWyslania(w: Wysylka): string {
  return w.dataWyslania ? formatDataPL(w.dataWyslania) : 'data nieznana';
}

export function DeklaracjePage(): JSX.Element {
  const store = useStore();
  const { sales, settings } = store;
  const wysylki = useWysylki();
  const rokAplikacji = useRok();
  const [rokHistorii, setRokHistorii] = useState<number | null>(null);
  const rok = rokHistorii ?? rokAplikacji;
  const lataRozliczen = dostepneLata(store);
  const lata = lataDeklaracji([...lataRozliczen, rok], wysylki);
  const dzis = todayISO();
  const r = useRozliczenie(rok);
  const [filtr, setFiltr] = useState<Filtr>('wszystkie');
  const [oznaczane, setOznaczane] = useState<Deklaracja[] | null>(null);
  const [odswiezanie, setOdswiezanie] = useState(false);
  const [blad, setBlad] = useState('');

  const wiersze = useMemo(
    () => deklaracjeMiesiecy(r.miesiace.map((m) => m.miesiac), wysylki, settings, dzis),
    [r, wysylki, settings, dzis],
  );
  const roczna = useMemo(
    () => deklaracja('pit', formularzPit(settings), String(rok), wysylki, dzis),
    [settings, rok, wysylki, dzis],
  );
  const wszystkie = [...wiersze.flatMap((w) => (w.jpk ? [w.jpk, w.zus] : [w.zus])), roczna];
  const doUzupelnienia = wszystkie.filter((d) => d.stan === 'niepotwierdzona' || d.stan === 'przygotowana');
  const doWyslania = wszystkie.filter((d) => d.stan === 'do_wyslania' || d.stan === 'odrzucona');
  const zalatwione = wszystkie.filter(czyZalatwiona).length;
  const wymagane = wszystkie.filter((d) => d.stan !== 'przyszla').length;
  const najblizsza = [...doWyslania].sort((a, b) => a.termin.localeCompare(b.termin))[0];

  const historia = wysylki.filter((w) =>
    (filtr === 'wszystkie' || w.typ === filtr) && (w.okres.startsWith(String(rok)) || w.dataWyslania.startsWith(String(rok))));

  function wybierzRok(nowy: number): void {
    const rozliczany = lataRozliczen.includes(nowy);
    setRokHistorii(rozliczany ? null : nowy);
    if (rozliczany) ustawRok(nowy);
  }

  async function odswiezStatusy(cicho: boolean): Promise<void> {
    setOdswiezanie(true);
    setBlad('');
    try {
      await odswiezWysylki();
      const lista = (await api.wysylki.lista()).filter(wTrakcie).slice(0, 10);
      const bledy: string[] = [];
      for (const w of lista) {
        try {
          await api.wysylki.odswiez(w.id);
        } catch (e) {
          bledy.push(`${w.formularz}: ${bladApi(e)}`);
        }
      }
      if (lista.length > 0) {
        await odswiezWysylki();
        if (lista.some((w) => w.typ === 'ksef')) await odswiezStore();
      }
      if (bledy.length > 0) setBlad(`Nie udało się pobrać statusu — ${bledy[0]}`);
      else if (!cicho) toast(lista.length > 0 ? 'Zaktualizowano statusy' : 'Wszystkie statusy są aktualne');
    } catch (e) {
      setBlad(bladApi(e));
    } finally {
      setOdswiezanie(false);
    }
  }

  useEffect(() => {
    void odswiezStatusy(true);
  }, []);

  async function usun(w: Wysylka): Promise<void> {
    if (!window.confirm(`Usunąć wpis ${w.formularz} za ${okresLabel(w.okres)}? Znika tylko informacja we Franku.`)) return;
    try {
      await api.wysylki.usun(w.id);
      await odswiezWysylki();
      toast('Usunięto wpis');
    } catch (e) {
      toast(bladApi(e), 'err');
    }
  }

  return (
    <>
      <div className="page-head">
        <div>
          <h2>Deklaracje</h2>
          <p>Co zostało już wysłane do urzędów, a co jeszcze czeka.</p>
        </div>
        <div className="page-actions">
          <select aria-label="Rok" className="compact" value={rok} onChange={(e) => wybierzRok(Number(e.target.value))}>
            {lata.map((x) => <option key={x} value={x}>{x}</option>)}
          </select>
          <button className="btn secondary" disabled={odswiezanie} onClick={() => void odswiezStatusy(false)}>
            <Icon name="repeat" size={15} /> {odswiezanie ? 'Sprawdzanie…' : 'Odśwież statusy'}
          </button>
        </div>
      </div>

      {blad && <div className="err-box" style={{ marginBottom: 16 }}>{blad}</div>}

      <div className="kpi-grid">
        <div className="kpi-card green">
          <div className="kpi-label">Wysłane {rok}</div>
          <div className="kpi-value">{zalatwione} z {wymagane}</div>
          <div className="kpi-sub">{settings.vatowiec ? 'JPK_V7, ZUS DRA i zeznanie roczne' : 'ZUS DRA i zeznanie roczne'}</div>
        </div>
        <div className={`kpi-card ${najblizsza ? 'amber' : 'green'}`}>
          <div className="kpi-label">Najbliższy termin</div>
          <div className="kpi-value">{najblizsza ? formatDataPL(najblizsza.termin) : 'brak'}</div>
          <div className="kpi-sub">{najblizsza ? `${najblizsza.formularz} za ${okresLabel(najblizsza.okres)}` : 'nic nie czeka na wysłanie'}</div>
        </div>
        <div className={`kpi-card ${doUzupelnienia.length > 0 ? 'amber' : 'green'}`}>
          <div className="kpi-label">Bez potwierdzenia</div>
          <div className="kpi-value">{doUzupelnienia.length}</div>
          <div className="kpi-sub">{doUzupelnienia.length > 0 ? 'minął termin, a Frank nie zna wysyłki' : 'wszystko potwierdzone'}</div>
        </div>
      </div>

      {doUzupelnienia.length > 0 && (
        <div className="info" style={{ marginBottom: 16, display: 'flex', gap: 10, alignItems: 'center', flexWrap: 'wrap' }}>
          <div style={{ flex: 1, minWidth: 240 }}>
            Deklaracje wysłane w innym programie albo na portalu urzędu oznacz ręcznie — Frank zna tylko własne wysyłki i historię przeniesioną z iFirma.
          </div>
          <button className="btn small" onClick={() => setOznaczane(doUzupelnienia)}>Uzupełnij wysłane</button>
        </div>
      )}

      <div className="card">
        <div className="card-head"><h3>Rok {rok}</h3></div>
        <div className="table-wrap">
          <table>
            <thead>
              <tr>
                <th>Okres</th>
                {settings.vatowiec && <th>JPK_V7</th>}
                <th>ZUS DRA</th>
                <th>Faktury w KSeF</th>
              </tr>
            </thead>
            <tbody>
              {[...wiersze].reverse().map((w) => {
                const faktury = sales.filter((s) => s.dataSprzedazy.startsWith(w.miesiac) && s.status !== 'robocza' && s.rodzaj !== 'proforma');
                const n = faktury.filter(wKsef).length;
                return (
                  <tr key={w.miesiac}>
                    <td><b>{monthLabel(w.miesiac)}</b></td>
                    {settings.vatowiec && <td>{w.jpk && <KomorkaDeklaracji d={w.jpk} onOznacz={() => setOznaczane([w.jpk!])} />}</td>}
                    <td><KomorkaDeklaracji d={w.zus} onOznacz={() => setOznaczane([w.zus])} /></td>
                    <td>
                      {faktury.length === 0
                        ? <span className="muted">brak faktur</span>
                        : <Badge tone={n === faktury.length ? 'green' : w.miesiac < OD_KSEF.slice(0, 7) ? 'gray' : 'amber'}>{n} z {faktury.length}</Badge>}
                    </td>
                  </tr>
                );
              })}
              <tr>
                <td><b>Zeznanie roczne</b></td>
                <td colSpan={settings.vatowiec ? 3 : 2}><KomorkaDeklaracji d={roczna} onOznacz={() => setOznaczane([roczna])} /></td>
              </tr>
            </tbody>
          </table>
        </div>
      </div>

      <div className="card">
        <div className="card-head">
          <div>
            <h3>Historia wysyłek</h3>
            <p>Każda wysyłka z numerem referencyjnym, plikiem i urzędowym potwierdzeniem (UPO).</p>
          </div>
        </div>
        <Pills
          label="Rodzaj"
          value={filtr}
          onChange={setFiltr}
          options={[
            { id: 'wszystkie', label: 'Wszystkie' },
            { id: 'jpk', label: 'JPK' },
            { id: 'zus', label: 'ZUS' },
            { id: 'pit', label: 'PIT' },
            { id: 'ksef', label: 'KSeF' },
          ]}
        />
        <div style={{ height: 12 }} />
        {historia.length === 0 ? (
          <Empty icon="send" title="Brak wysyłek" hint="Pojawią się tu dokumenty wysłane z Franka, przeniesione z iFirma i oznaczone ręcznie." />
        ) : (
          <div className="table-wrap">
            <table>
              <thead><tr><th>Wysłano</th><th>Dokument</th><th>Status</th><th className="num">Kwota</th><th /></tr></thead>
              <tbody>
                {historia.map((w) => (
                  <tr key={w.id}>
                    <td style={{ whiteSpace: 'nowrap' }}>{dzienWyslania(w)}<span className="sub">{w.dataWyslania.slice(11, 16)}</span></td>
                    <td>
                      <b>{w.formularz}</b>{w.celZlozenia === 2 && <> <Badge tone="blue">korekta</Badge></>}
                      <span className="sub">{[okresLabel(w.okres), opisZrodla(w)].filter(Boolean).join(' • ')}</span>
                      {w.numerReferencyjny && <span className="sub mono" style={{ overflowWrap: 'anywhere' }}>{w.numerReferencyjny}</span>}
                    </td>
                    <td>
                      {wTrakcie(w) ? <Badge tone="blue">Urząd przetwarza</Badge> : <Badge tone={STATUS_WYSYLKI[w.status].tone}>{STATUS_WYSYLKI[w.status].label}</Badge>}
                      {w.opis && <span className="sub" style={{ maxWidth: 340, whiteSpace: 'normal' }}>{w.opis}</span>}
                    </td>
                    <td className="num">{w.kwota != null ? fmtMoney(w.kwota) : '—'}</td>
                    <td className="actions"><AkcjeWpisu w={w} onUsun={() => void usun(w)} /></td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </div>

      {oznaczane && <OznaczModal lista={oznaczane} onClose={() => setOznaczane(null)} />}
    </>
  );
}

function KomorkaDeklaracji({ d, onOznacz }: { d: Deklaracja; onOznacz: () => void }): JSX.Element {
  const m = STAN[d.stan];
  const wpis = d.wpis;
  const cel = d.typ === 'jpk' ? 'jpk' : d.typ === 'zus' ? 'zus' : null;
  return (
    <div>
      <div className="btn-group">
        <Badge tone={wpis && wTrakcie(wpis) ? 'blue' : m.tone} title={m.opis}>{wpis && wTrakcie(wpis) ? 'Urząd przetwarza' : m.label}</Badge>
        {!czyZalatwiona(d) && d.stan !== 'przyszla' && (
          <>
            {cel && (d.stan === 'do_wyslania' || d.stan === 'odrzucona') && (
              <button className="btn ghost small" onClick={() => navigate('integracje', cel)}>{d.typ === 'zus' ? 'Przygotuj' : 'Wyślij'}</button>
            )}
            {d.typ === 'pit' && <button className="btn ghost small" onClick={() => navigate('podatki', 'roczny')}>Przygotuj</button>}
            <button className="btn ghost small" onClick={onOznacz}>Oznacz jako wysłaną</button>
          </>
        )}
      </div>
      <span className="sub">
        {wpis && czyZalatwiona(d) ? [d.formularz, dzienWyslania(wpis), opisZrodla(wpis)].filter(Boolean).join(' • ') : `${d.formularz} • termin ${formatDataPL(d.termin)}`}
      </span>
    </div>
  );
}

function AkcjeWpisu({ w, onUsun }: { w: Wysylka; onUsun: () => void }): JSX.Element | null {
  const items: MenuItem[] = [];
  const otworz = (plik: 'upo' | 'xml'): void => {
    const a = document.createElement('a');
    a.href = api.wysylki.plik(w.id, plik);
    a.click();
  };
  if (w.maUpo) items.push({ label: 'Pobierz UPO', icon: 'checkCircle', onClick: () => otworz('upo') });
  if (w.maXml) items.push({ label: (w.typ === 'pit' && w.kodStatusu == null) || w.status === 'przygotowana' ? 'Pobierz plik XML' : 'Pobierz wysłany plik XML', icon: 'code', onClick: () => otworz('xml') });
  if (w.zrodlo !== 'frank' || w.typ === 'zus' || (w.typ === 'pit' && !w.kodStatusu) || w.status === 'odrzucona' || w.status === 'przygotowana')
    items.push({ label: 'Usuń wpis', icon: 'trash', danger: true, sep: items.length > 0, onClick: onUsun });
  return items.length > 0 ? <Menu label="" items={items} /> : null;
}

function OznaczModal({ lista, onClose }: { lista: Deklaracja[]; onClose: () => void }): JSX.Element {
  const jedna = lista.length === 1 ? lista[0] : null;
  const [wybrane, setWybrane] = useState(() => new Set(lista.map((d) => `${d.typ}-${d.okres}`)));
  const [data, setData] = useState(jedna ? todayISO() : '');
  const [numer, setNumer] = useState('');
  const [busy, setBusy] = useState(false);
  const zaznaczone = lista.filter((d) => wybrane.has(`${d.typ}-${d.okres}`));

  function przelacz(klucz: string): void {
    const n = new Set(wybrane);
    if (!n.delete(klucz)) n.add(klucz);
    setWybrane(n);
  }

  async function zapisz(): Promise<void> {
    setBusy(true);
    try {
      const wpisy: WysylkaReczna[] = zaznaczone.map((d) => ({
        typ: d.typ, formularz: d.formularz, okres: d.okres,
        dataWyslania: data || undefined, numerReferencyjny: jedna ? numer || undefined : undefined,
      }));
      await api.wysylki.oznacz(wpisy);
      await odswiezWysylki();
      toast(wpisy.length === 1 ? 'Oznaczono jako wysłaną' : `Oznaczono jako wysłane: ${wpisy.length}`);
      onClose();
    } catch (e) {
      toast(bladApi(e), 'err');
      setBusy(false);
    }
  }

  return (
    <Modal
      title={jedna ? `${jedna.formularz} za ${okresLabel(jedna.okres)}` : 'Które deklaracje są już wysłane?'}
      onClose={onClose}
      foot={
        <>
          <button className="btn secondary" onClick={onClose}>Anuluj</button>
          <button className="btn" disabled={busy || zaznaczone.length === 0} onClick={() => void zapisz()}>
            {jedna ? 'Oznacz jako wysłaną' : `Oznacz wybrane (${zaznaczone.length})`}
          </button>
        </>
      }
    >
      <div className="stack">
        <p className="muted" style={{ margin: 0 }}>To tylko zapis we Franku — nic nie zostanie wysłane do urzędu.</p>
        {!jedna && (
          <div style={{ display: 'flex', flexDirection: 'column', gap: 6, maxHeight: 320, overflowY: 'auto' }}>
            {lista.map((d) => {
              const klucz = `${d.typ}-${d.okres}`;
              return (
                <label key={klucz} className="inline" style={{ fontWeight: 400 }}>
                  <input type="checkbox" checked={wybrane.has(klucz)} onChange={() => przelacz(klucz)} />
                  <span><b>{d.formularz}</b> za {okresLabel(d.okres)}</span>
                </label>
              );
            })}
          </div>
        )}
        <div className={jedna ? 'form-grid-2' : undefined}>
          <Field label="Data wysłania" hint={jedna ? undefined : 'Zostaw puste, jeśli daty są różne.'}>
            <input type="date" max={todayISO()} value={data} onChange={(e) => setData(e.target.value)} />
          </Field>
          {jedna && (
            <Field label="Numer referencyjny / UPO" hint="Opcjonalnie.">
              <input value={numer} onChange={(e) => setNumer(e.target.value)} />
            </Field>
          )}
        </div>
      </div>
    </Modal>
  );
}
