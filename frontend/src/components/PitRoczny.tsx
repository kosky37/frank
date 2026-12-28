import { useEffect, useState, type JSX } from 'react';
import type { Pozycja, Sekcja } from '../../src-shared/tax/pit28.js';
import type { RozliczenieRoku } from '../../src-shared/tax/rok.js';
import type { SalesInvoice, TaxpayerSettings } from '../../src-shared/tax/types.js';
import { deklaracja, formularzPit, odswiezWysylki, useWysylki } from '../lib/deklaracje.js';
import { fmtMoney, formatDataPL, todayISO } from '../lib/format.js';
import type { Wysylka } from '../lib/api.js';
import { bladApi, pobierzPlik } from '../lib/http.js';
import {
  apiPitRoczny, maWzor, przelewRoczny, punktyKompletnosci, roczneDochodowe, roczneRyczalt, terminyZeznania,
  useDanePitRoczne, wartosciTekst, zadanieZeznania, type DanePitRoczne, type Punkt,
} from '../lib/pitRoczny.js';
import { navigate } from '../lib/router.js';
import { przelewTekst } from '../lib/rozliczenie.js';
import { useOdhaczone } from '../lib/terminy.js';
import { WyslijModal } from './PitWyslij.js';
import { DaneDodatkowe, SkladkiIWplaty } from './PitRocznyDane.js';
import { Badge, Field, Icon, Modal, kopiuj, toast, type BadgeTone } from './ui.js';

const SEKCJE: { id: Sekcja; label: string }[] = [
  { id: 'przychody', label: 'Przychody' },
  { id: 'odliczenia', label: 'Odliczenia' },
  { id: 'podstawa', label: 'Podstawa' },
  { id: 'podatek', label: 'Podatek' },
  { id: 'rozliczenie', label: 'Wpłaty i wynik' },
];

const STAN: Record<Punkt['stan'], { ikona: 'checkCircle' | 'alert' | 'x'; klasa: string }> = {
  ok: { ikona: 'checkCircle', klasa: 'text-green' },
  uwaga: { ikona: 'alert', klasa: 'text-amber' },
  brak: { ikona: 'x', klasa: 'text-red' },
};

const CELE: Record<NonNullable<Punkt['cel']>, { label: string; idz: () => void }> = {
  ustawienia: { label: 'Uzupełnij', idz: () => navigate('ustawienia') },
  sprzedaz: { label: 'Pokaż faktury', idz: () => navigate('sprzedaz') },
  terminy: { label: 'Pokaż płatności', idz: () => navigate('terminy') },
  adres: { label: 'Uzupełnij', idz: () => {
    const el = document.getElementById('pit-adres') as HTMLDetailsElement | null;
    if (!el) return;
    el.open = true;
    el.scrollIntoView({ behavior: 'smooth', block: 'center' });
    el.querySelector('input')?.focus({ preventScroll: true });
  } },
};

function Naglowek({ nr, tytul, opis }: { nr: number; tytul: string; opis?: string }): JSX.Element {
  return (
    <div className="card-head" style={{ marginBottom: 12 }}>
      <div>
        <h3>{nr}. {tytul}</h3>
        {opis && <p>{opis}</p>}
      </div>
    </div>
  );
}

export function PitRoczny({ rok, r, sales, settings }: {
  rok: number; r: RozliczenieRoku; sales: SalesInvoice[]; settings: TaxpayerSettings;
}): JSX.Element {
  const [dane, zmien] = useDanePitRoczne(rok);
  const odhaczone = useOdhaczone();
  const wysylki = useWysylki();
  const dzis = todayISO();
  const ryczalt = settings.formaOpodatkowania === 'ryczalt';
  const formularz = formularzPit(settings);
  const terminy = terminyZeznania(rok);
  const d = deklaracja('pit', formularz, String(rok), wysylki, dzis);
  const punkty = punktyKompletnosci(r, sales, settings, dane, odhaczone, dzis);
  const roczne = ryczalt ? roczneRyczalt(r, settings, dane) : null;
  const dochodowe = ryczalt ? null : roczneDochodowe(r, settings, dane);
  const nalezny = roczne?.wynik.nalezny ?? dochodowe?.nalezny ?? 0;
  const wplacony = roczne?.wynik.wplacony ?? dochodowe?.wplacony ?? 0;
  const roznica = nalezny - wplacony;
  const przetwarzane = d.stan === 'wyslana' && d.wpis?.zrodlo === 'frank' && d.wpis.kodStatusu != null;
  const stan: { tone: BadgeTone; label: string } = przetwarzane ? { tone: 'blue', label: d.wpis?.numerReferencyjny ? 'Urząd przetwarza' : 'Sprawdź w urzędzie' } : d.stan === 'przyjeta' ? { tone: 'green', label: 'Złożone, jest UPO' }
    : d.stan === 'wyslana' ? { tone: 'green', label: 'Złożone' }
      : d.stan === 'odrzucona' ? { tone: 'red', label: 'Odrzucone' }
        : d.stan === 'przygotowana' ? { tone: 'amber', label: 'Plik gotowy, niezłożone' }
          : { tone: 'gray', label: 'Niezłożone' };

  return (
    <>
      <div className="card">
        <div className="card-head">
          <div>
            <h3>Zeznanie {formularz} za {rok}</h3>
            <p>Składasz od {formatDataPL(terminy.od)} do {formatDataPL(terminy.do)}. Do tego dnia płacisz też dopłatę.</p>
          </div>
          <Badge tone={stan.tone}>{stan.label}</Badge>
        </div>
        <div className="totals" style={{ justifyContent: 'flex-start', marginTop: 12 }}>
          <div className="t">Należny podatek<b>{fmtMoney(nalezny)}</b></div>
          <div className="t">Wpłacone w roku<b>{fmtMoney(wplacony)}</b></div>
          <div className="t grand">{roznica > 0 ? 'Dopłata' : 'Nadpłata'}<b>{fmtMoney(Math.abs(roznica))}</b></div>
        </div>
      </div>

      <div className="card">
        <Naglowek nr={1} tytul="Sprawdź dane roku" />
        <div className="list">
          {punkty.map((p) => {
            const s = STAN[p.stan];
            const cel = p.cel ? CELE[p.cel] : null;
            return (
              <div key={p.id} className="list-row">
                <span className={s.klasa}><Icon name={s.ikona} size={18} /></span>
                <div className="main"><b>{p.tekst}</b>{p.opis && <small>{p.opis}</small>}</div>
                {cel && p.stan !== 'ok' && <button className="btn ghost small" onClick={cel.idz}>{cel.label}</button>}
              </div>
            );
          })}
        </div>
      </div>

      <div className="card">
        <Naglowek nr={2} tytul="Uzupełnij to, czego Frank nie wie" opis="Puste pole oznacza kwotę z księgi Franka albo zero." />
        <div className="stack">
          <SkladkiIWplaty
            dane={dane} zmien={zmien} ryczalt={ryczalt}
            ksiega={roczne?.ksiega ?? {
              rok,
              spoleczne: roczneDochodowe(r, settings, {}).spoleczne,
              zdrowotna: roczneDochodowe(r, settings, {}).zdrowotna,
              wplacone: r.pitZaliczki,
            }}
          />
          {ryczalt && <DaneDodatkowe dane={dane} zmien={zmien} />}
          {ryczalt && (
            <p className="muted" style={{ margin: 0 }}>
              Frank nie obsługuje: przychodów ze spółek, przychodów z zagranicy, ulgi odsetkowej (PIT/D) i złych długów z poprzednich lat.
              Jeśli je masz, wypełnij zeznanie w e-Urzędzie Skarbowym.
            </p>
          )}
        </div>
      </div>

      {roczne && <Wyliczenie rok={rok} roczne={roczne} kwartalnie={r.kwartalnyPit} />}
      {dochodowe && <WyliczenieDochodowe w={dochodowe} formularz={formularz} />}
      <Wynik rok={rok} kwota={roznica} settings={settings} iban={dane.iban} termin={terminy.do} />
      <Zlozenie
        rok={rok} formularz={formularz} settings={settings} dane={dane} roczne={roczne} terminy={terminy} dzis={dzis}
        blokady={punkty.filter((p) => p.stan === 'brak').map((p) => p.tekst)} zlozone={d.stan === 'przyjeta' || d.stan === 'wyslana'}
        potwierdzone={d.stan === 'przyjeta'} wpis={d.wpis}
        uwagi={punkty.filter((p) => p.stan === 'uwaga').map((p) => p.tekst)}
      />
    </>
  );
}

function Wyliczenie({ rok, roczne, kwartalnie }: {
  rok: number; roczne: ReturnType<typeof roczneRyczalt>; kwartalnie: boolean;
}): JSX.Element {
  const { wynik, porownanie } = roczne;
  const wierszeSekcji = (s: Sekcja): Pozycja[] => wynik.pozycje.filter((p) => p.sekcja === s);
  return (
    <div className="card flush">
      <div className="card-head">
        <div>
          <h3>3. Wyliczenie pole po polu</h3>
          <p>Numery pól z wzoru PIT-28 (28) za 2026 rok. Te kwoty przepisujesz do zeznania.</p>
        </div>
        <button className="btn secondary small" onClick={() => kopiuj(wartosciTekst(rok, wynik), 'Skopiowano kwoty zeznania')}>
          <Icon name="copy" size={15} /> Kopiuj kwoty
        </button>
      </div>
      <div className="table-wrap" style={{ marginTop: 12 }}>
        <table>
          <thead><tr><th>Pole</th><th>Co to jest</th><th className="num">Kwota</th></tr></thead>
          {SEKCJE.filter((s) => wierszeSekcji(s.id).length > 0).map((s) => (
            <tbody key={s.id}>
              <tr><td colSpan={3} className="dl-title" style={{ background: 'var(--surface-2)' }}>{s.label}</td></tr>
              {wierszeSekcji(s.id).map((p) => (
                <tr key={p.pole}>
                  <td className="mono">{p.pole.replace('P_', '')}</td>
                  <td>{p.nazwa}<span className="sub">{p.skad}</span></td>
                  <td className="num">{fmtMoney(p.kwota)}</td>
                </tr>
              ))}
            </tbody>
          ))}
        </table>
      </div>
      <div className="stack" style={{ padding: 20 }}>
        <div className={Math.abs(porownanie.roznicaZaokraglen) <= 12 ? 'info' : 'warn'}>
          Kontrola: ryczałt za {kwartalnie ? 'kwartały' : 'miesiące'} z księgi to {fmtMoney(porownanie.sumaOkresow)}, a roczny z tych samych danych {fmtMoney(porownanie.zKsiegi)}.{' '}
          {porownanie.roznicaZaokraglen === 0
            ? 'Kwoty są równe.'
            : Math.abs(porownanie.roznicaZaokraglen) <= 12
              ? `Różnica ${fmtMoney(Math.abs(porownanie.roznicaZaokraglen))} wynika z zaokrąglania każdego okresu do pełnych złotych.`
              : `Różnica ${fmtMoney(Math.abs(porownanie.roznicaZaokraglen))} jest większa niż zaokrąglenia. Zwykle daje ją zmiana proporcji stawek w ciągu roku.`}
          {porownanie.roznicaDanych !== 0 && ` Dane wpisane w kroku 2 ${porownanie.roznicaDanych > 0 ? 'zwiększają' : 'zmniejszają'} podatek o ${fmtMoney(Math.abs(porownanie.roznicaDanych))}.`}
        </div>
        {wynik.uwagi.map((u) => <div key={u} className="warn">{u}</div>)}
        {wynik.bledy.map((b) => <div key={b} className="err-box">{b}</div>)}
        {rok !== 2026 && <div className="warn">Wzór i limity ulg dotyczą 2026 roku. Dla {rok} roku sprawdź numery pól i kwoty w obowiązującym formularzu.</div>}
      </div>
    </div>
  );
}

function WyliczenieDochodowe({ w, formularz }: { w: ReturnType<typeof roczneDochodowe>; formularz: string }): JSX.Element {
  return (
    <div className="card">
      <Naglowek nr={3} tytul="Wyliczenie" opis={`Dla ${formularz} Frank liczy podatek, ale nie tworzy pliku zeznania.`} />
      <dl className="dl" style={{ maxWidth: 560 }}>
        <dt>Przychód</dt><dd>{fmtMoney(w.przychod)}</dd>
        <dt>Koszty</dt><dd>{fmtMoney(w.koszty)}</dd>
        <dt>Odliczone składki zapłacone w roku</dt><dd>{fmtMoney(w.odliczone)}</dd>
        <dt>Podstawa opodatkowania</dt><dd>{fmtMoney(w.podstawa)}</dd>
        <dt>Podatek należny</dt><dd><b>{fmtMoney(w.nalezny)}</b></dd>
        <dt>Wpłacone zaliczki</dt><dd>{fmtMoney(w.wplacony)}</dd>
      </dl>
      <p className="muted">{w.opis}.</p>
      <div className="info">Ulgi, inne dochody i wspólne rozliczenie małżonków wpisz w e-Urzędzie Skarbowym. Nie ma ich w tej kwocie.</div>
      {w.danina > 0 && (
        <div className="warn" style={{ marginTop: 10 }}>Danina solidarnościowa (PIT-DS): <b>{fmtMoney(w.danina)}</b>, 4% dochodu ponad 1 mln zł.</div>
      )}
    </div>
  );
}

function Wynik({ rok, kwota, settings, iban, termin }: {
  rok: number; kwota: number; settings: TaxpayerSettings; iban?: string; termin: string;
}): JSX.Element {
  const przelew = przelewRoczny(rok, kwota, settings);
  return (
    <div className="card">
      <Naglowek nr={4} tytul={kwota > 0 ? 'Dopłata' : kwota < 0 ? 'Nadpłata' : 'Nic nie dopłacasz'} />
      {kwota > 0 && przelew && (
        <div className="stack">
          <dl className="dl" style={{ maxWidth: 640 }}>
            <dt>Odbiorca</dt><dd>{przelew.odbiorca}</dd>
            <dt>Rachunek</dt><dd className="mono">{przelew.rachunek.replace(/(\d{2})(?=(\d{4})+$)/, '$1 ').replace(/(\d{4})(?=\d)/g, '$1 ')}</dd>
            <dt>Kwota</dt><dd><b>{fmtMoney(przelew.kwota)}</b></dd>
            <dt>Tytuł</dt><dd className="mono">{przelew.tytul}</dd>
            <dt>Termin</dt><dd>{formatDataPL(termin)}</dd>
          </dl>
          <p className="muted" style={{ margin: 0 }}>W przelewie podatkowym wybierz symbol {formularzPit(settings)} i okres: rok {rok}. Tytuł może wtedy zostać pusty.</p>
          <div>
            <button className="btn secondary small" onClick={() => kopiuj(przelewTekst(przelew), 'Skopiowano dane przelewu')}><Icon name="copy" size={15} /> Kopiuj dane przelewu</button>
          </div>
        </div>
      )}
      {kwota > 0 && !przelew && <div className="warn">Uzupełnij poprawny NIP w Ustawieniach, żeby zobaczyć numer mikrorachunku.</div>}
      {kwota < 0 && (
        <p style={{ margin: 0 }}>
          Urząd zwróci {fmtMoney(-kwota)} {iban?.trim() ? 'na rachunek wpisany w kroku 2.' : 'na rachunek, który ma w rejestrze. Inny rachunek wpiszesz w kroku 2.'}
        </p>
      )}
      {kwota === 0 && <p className="muted" style={{ margin: 0 }}>Wpłaty w ciągu roku pokrywają cały podatek.</p>}
    </div>
  );
}

function Zlozenie({ rok, formularz, settings, dane, roczne, terminy, dzis, blokady, zlozone, potwierdzone, wpis, uwagi }: {
  rok: number; formularz: string; settings: TaxpayerSettings; dane: DanePitRoczne; roczne: ReturnType<typeof roczneRyczalt> | null;
  terminy: { od: string; do: string }; dzis: string; blokady: string[]; zlozone: boolean; potwierdzone: boolean; wpis?: Wysylka; uwagi: string[];
}): JSX.Element {
  const [zajete, setZajete] = useState(false);
  const [blad, setBlad] = useState('');
  const [sprawdzony, setSprawdzony] = useState('');
  const [potwierdzanie, setPotwierdzanie] = useState(false);
  const [wysylanie, setWysylanie] = useState(false);
  const [testowa, setTestowa] = useState(false);
  useEffect(() => {
    void apiPitRoczny.bramka().then((b) => setTestowa(b.testowa)).catch(() => undefined);
  }, []);
  const plik = maWzor(settings, rok) && !!roczne;
  const zFranka = wpis?.zrodlo === 'frank' && wpis.kodStatusu != null;
  const wToku = zFranka && wpis.status === 'wyslana';
  const powodWysylki = dzis < terminy.od && !testowa ? `Wysyłka z Franka ruszy ${formatDataPL(terminy.od)}.`
    : wToku ? 'Poprzednia wysyłka czeka na wynik. Sprawdź go w Deklaracjach.'
      : zlozone && !dane.korekta ? 'Zeznanie jest już złożone. Żeby je poprawić, zaznacz korektę w kroku 2.' : '';
  const zakonczony = dzis > `${rok}-12-31`;
  const powody = [...blokady, ...(roczne?.wynik.bledy ?? [])];
  const klucz = roczne ? JSON.stringify(zadanieZeznania(rok, roczne.wynik, dane)) : '';

  async function wykonaj(f: () => Promise<void>): Promise<void> {
    setZajete(true);
    setBlad('');
    try {
      await f();
    } catch (e) {
      setSprawdzony('');
      setBlad(bladApi(e));
    } finally {
      setZajete(false);
    }
  }

  async function sprawdz(): Promise<void> {
    if (!roczne) return;
    const w = await apiPitRoczny.podglad(zadanieZeznania(rok, roczne.wynik, dane));
    if (w.walidacja.ok && !w.walidacja.pominieta) {
      setSprawdzony(klucz);
      return;
    }
    setSprawdzony('');
    setBlad(w.walidacja.pominieta
      ? `Nie udało się sprawdzić pliku ze schematem: ${w.walidacja.bledy[w.walidacja.bledy.length - 1] ?? 'nieznany powód'}`
      : `Plik nie jest zgodny ze schematem: ${w.walidacja.bledy[0] ?? 'nieznany błąd'}`);
  }

  async function zapisz(): Promise<void> {
    if (!roczne) return;
    const w = await apiPitRoczny.zapisz(zadanieZeznania(rok, roczne.wynik, dane));
    pobierzPlik(`${formularz}-${rok}${dane.korekta ? '-korekta' : ''}.xml`, w.xml);
    setSprawdzony(klucz);
    await odswiezWysylki();
    toast('Zapisano plik w Deklaracjach. Zeznanie nie zostało wysłane.');
  }

  return (
    <div className="card">
      <Naglowek nr={5} tytul="Złóż zeznanie" opis="Wyślij z Franka albo złóż je samodzielnie w e-Urzędzie Skarbowym." />
      <div className="stack">
        {plik ? (
          <>
            {powody.length > 0 && (
              <div className="warn">
                Zanim powstanie plik, popraw:
                <ul style={{ margin: '6px 0 0', paddingLeft: 18 }}>{powody.map((p) => <li key={p}>{p}</li>)}</ul>
              </div>
            )}
            {powody.length === 0 && !zakonczony && <div className="info">Plik możesz już sprawdzić. Zapiszesz go po 31 grudnia {rok}.</div>}
            {sprawdzony !== '' && sprawdzony === klucz && <div className="ok-box">Plik jest zgodny ze schematem Ministerstwa Finansów PIT-28 (28), wersja 1-1E.</div>}
            {blad && <div className="err-box" role="alert">{blad}</div>}
            {wToku && !wpis.numerReferencyjny && <div className="err-box" role="alert">{wpis.opis}</div>}
            {powodWysylki && powody.length === 0 && <div className="info">{powodWysylki}</div>}
            <div className="btn-group">
              <button className="btn" disabled={zajete || powody.length > 0 || powodWysylki !== ''} onClick={() => setWysylanie(true)}>
                <Icon name="send" size={16} /> {dane.korekta ? 'Wyślij korektę' : 'Wyślij do urzędu'}
              </button>
              <button className="btn secondary" disabled={zajete || powody.length > 0} onClick={() => void wykonaj(sprawdz)}>
                <Icon name="checkCircle" size={16} /> Sprawdź plik
              </button>
              <button className="btn secondary" disabled={zajete || powody.length > 0 || !zakonczony} onClick={() => void wykonaj(zapisz)}>
                <Icon name="download" size={16} /> Zapisz plik XML
              </button>
            </div>
          </>
        ) : (
          <div className="info">
            {settings.formaOpodatkowania === 'ryczalt'
              ? `Frank ma wzór PIT-28 tylko za 2026 rok, więc pliku za ${rok} nie zrobi.`
              : `Pliku ${formularz} Frank nie tworzy. Kwoty z kroku 3 przepisz do zeznania.`}
          </div>
        )}
        <div>
          <b>{plik ? 'Jak złożyć samodzielnie' : 'Jak złożyć'}</b>
          <ol style={{ margin: '6px 0 0', paddingLeft: 20, lineHeight: 1.7 }}>
            <li>Od {formatDataPL(terminy.od)} zaloguj się do e-Urzędu Skarbowego i otwórz Twój e-PIT, formularz {formularz}.</li>
            <li>Porównaj kwoty z krokiem 3 i popraw te, które się różnią. Przychód z firmy zwykle wpisujesz samodzielnie.</li>
            <li>Wyślij zeznanie i pobierz urzędowe poświadczenie odbioru (UPO).</li>
            <li>Wróć tutaj i oznacz zeznanie jako złożone.</li>
          </ol>
          {plik && <p className="muted" style={{ marginBottom: 0 }}>Plik XML to kontrola zgodności i kopia dla Ciebie. Kwoty wpisujesz w e-Urzędzie Skarbowym.</p>}
        </div>
        <div className="btn-group">
          <a className="btn secondary" href="https://urzadskarbowy.gov.pl" target="_blank" rel="noreferrer"><Icon name="external" size={16} /> e-Urząd Skarbowy</a>
          {(!zFranka || !zlozone || !wpis.numerReferencyjny || dane.korekta) && (
            <button className="btn secondary" disabled={!zakonczony} title={zakonczony ? undefined : 'Rok jeszcze trwa'} onClick={() => setPotwierdzanie(true)}>
              <Icon name="check" size={16} /> {potwierdzone ? 'Zmień potwierdzenie' : zlozone && !wToku ? 'Dodaj UPO' : 'Oznacz jako złożone'}
            </button>
          )}
          <button className="btn ghost" onClick={() => navigate('deklaracje')}>Pokaż Deklaracje</button>
        </div>
      </div>
      {wysylanie && roczne && (
        <WyslijModal
          rok={rok} wynik={roczne.wynik} dane={dane} settings={settings} uwagi={uwagi} termin={terminy.do} testowa={testowa}
          onClose={() => setWysylanie(false)}
        />
      )}
      {potwierdzanie && <PotwierdzModal rok={rok} formularz={formularz} korekta={!!dane.korekta} onClose={() => setPotwierdzanie(false)} />}
    </div>
  );
}

function PotwierdzModal({ rok, formularz, korekta, onClose }: { rok: number; formularz: string; korekta: boolean; onClose: () => void }): JSX.Element {
  const [data, setData] = useState(todayISO());
  const [numer, setNumer] = useState('');
  const [maUpo, setMaUpo] = useState(false);
  const [upo, setUpo] = useState<{ nazwa: string; tresc: string } | null>(null);
  const [blad, setBlad] = useState('');
  const [zajete, setZajete] = useState(false);

  async function wybierz(plik: File | undefined): Promise<void> {
    setBlad('');
    setUpo(plik ? { nazwa: plik.name, tresc: await plik.text() } : null);
  }

  async function zapisz(): Promise<void> {
    setZajete(true);
    setBlad('');
    try {
      await apiPitRoczny.potwierdz({
        formularz, rok, dataWyslania: data, numerReferencyjny: numer.trim() || undefined, maUpo, upo: upo?.tresc, celZlozenia: korekta ? 2 : 1,
      });
      await odswiezWysylki();
      toast('Zeznanie oznaczone jako złożone');
      onClose();
    } catch (e) {
      setBlad(bladApi(e));
      setZajete(false);
    }
  }

  return (
    <Modal
      title={`${formularz} za ${rok}: potwierdzenie złożenia`}
      onClose={onClose}
      foot={
        <>
          <button className="btn secondary" onClick={onClose}>Anuluj</button>
          <button className="btn" disabled={zajete || !data} onClick={() => void zapisz()}>Oznacz jako złożone</button>
        </>
      }
    >
      <div className="stack">
        <p className="muted" style={{ margin: 0 }}>To zapis we Franku. Nic nie zostanie wysłane do urzędu.</p>
        <div className="form-grid-2">
          <Field label="Data złożenia"><input type="date" max={todayISO()} value={data} onChange={(e) => setData(e.target.value)} /></Field>
          <Field label="Numer dokumentu z UPO" hint="Opcjonalnie."><input value={numer} onChange={(e) => setNumer(e.target.value)} /></Field>
        </div>
        <Field label="Plik UPO w XML" hint="Opcjonalnie. UPO w PDF zachowaj u siebie i zaznacz pole poniżej.">
          <input type="file" accept=".xml,application/xml,text/xml" onChange={(e) => void wybierz(e.target.files?.[0])} />
        </Field>
        <label className="inline"><input type="checkbox" checked={maUpo || !!upo} disabled={!!upo} onChange={(e) => setMaUpo(e.target.checked)} /> Mam urzędowe poświadczenie odbioru (UPO)</label>
        {blad && <div className="err-box" role="alert">{blad}</div>}
      </div>
    </Modal>
  );
}
