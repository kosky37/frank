import { useState, type JSX } from 'react';
import type { WynikPit28 } from '../../src-shared/tax/pit28.js';
import type { TaxpayerSettings } from '../../src-shared/tax/types.js';
import type { Wysylka } from '../lib/api.js';
import { odswiezWysylki } from '../lib/deklaracje.js';
import { fmtMoney, formatDataPL, todayISO } from '../lib/format.js';
import { bladApi } from '../lib/http.js';
import { apiPitRoczny, przychodAutoryzujacy, zadanieZeznania, type DanePitRoczne } from '../lib/pitRoczny.js';
import { updateSettings } from '../lib/store.js';
import { Field, Icon, Modal } from './ui.js';

export function WyslijModal({ rok, wynik, dane, settings, uwagi, termin, testowa, onClose }: {
  rok: number; wynik: WynikPit28; dane: DanePitRoczne; settings: TaxpayerSettings; uwagi: string[]; termin: string; testowa: boolean; onClose: () => void;
}): JSX.Element {
  const rokPrzychodu = Number(todayISO().slice(0, 4)) - 2;
  const [przychod, setPrzychod] = useState(() => String(przychodAutoryzujacy(settings, rokPrzychodu) ?? ''));
  const [zgoda, setZgoda] = useState(false);
  const [zajete, setZajete] = useState(false);
  const [blad, setBlad] = useState('');
  const [wpis, setWpis] = useState<Wysylka | null>(null);
  const kwota = Number(przychod);
  const przychodOk = przychod.trim() !== '' && Number.isFinite(kwota) && kwota >= 0;

  async function wyslij(): Promise<void> {
    setZajete(true);
    setBlad('');
    try {
      updateSettings({ autoryzacjaPrzychod: kwota, autoryzacjaPrzychodRok: rokPrzychodu });
      setWpis(await apiPitRoczny.wyslij(zadanieZeznania(rok, wynik, dane), kwota));
    } catch (e) {
      setBlad(bladApi(e));
      setZgoda(false);
    } finally {
      await odswiezWysylki().catch(() => undefined);
      setZajete(false);
    }
  }

  const tytul = `${dane.korekta ? 'Korekta' : 'Wysyłka'} PIT-28 za ${rok}`;
  if (wpis) {
    return (
      <Modal title={tytul} onClose={onClose} foot={<button className="btn" onClick={onClose}>Zamknij</button>}>
        <div className="stack">
          {wpis.status === 'przyjeta' && <div className="ok-box">Urząd przyjął zeznanie. UPO jest zapisane w Deklaracjach.</div>}
          {wpis.status === 'wyslana' && <div className="info">Zeznanie jest w urzędzie i czeka na wynik. Sprawdź go później w Deklaracjach, przycisk „Odśwież statusy”. Nie wysyłaj drugi raz.</div>}
          {wpis.status === 'odrzucona' && <div className="err-box" role="alert">Urząd odrzucił zeznanie, więc nie jest złożone. {wpis.opis}</div>}
          {wpis.numerReferencyjny && <Field label="Numer dokumentu"><input readOnly className="mono" value={wpis.numerReferencyjny} /></Field>}
          {wpis.status !== 'odrzucona' && wynik.doZaplaty > 0 && <div className="warn">Zapłać {fmtMoney(wynik.doZaplaty)} do {formatDataPL(termin)}. Dane przelewu są w kroku 4.</div>}
        </div>
      </Modal>
    );
  }

  return (
    <Modal
      title={tytul}
      onClose={() => { if (!zajete) onClose(); }}
      foot={
        <>
          <button className="btn secondary" disabled={zajete} onClick={onClose}>Anuluj</button>
          <button className="btn" disabled={zajete || !zgoda || !przychodOk} onClick={() => void wyslij()}>
            <Icon name="send" size={16} /> {zajete ? 'Wysyłanie, do 2 minut…' : testowa ? 'Wyślij na bramkę testową' : 'Złóż zeznanie'}
          </button>
        </>
      }
    >
      <div className="stack">
        {testowa && <div className="warn">Włączona jest bramka testowa. Zeznanie nie trafi do urzędu.</div>}
        <dl className="dl">
          <dt>Podatnik</dt><dd>{settings.wlascicielImie} {settings.wlascicielNazwisko}</dd>
          <dt>Kod urzędu skarbowego</dt><dd>{settings.kodUrzedu}</dd>
          <dt>Przychód za {rok}</dt><dd>{fmtMoney(wynik.przychod)}</dd>
          <dt>Należny podatek</dt><dd>{fmtMoney(wynik.nalezny)}</dd>
          <dt>Wpłacony ryczałt</dt><dd>{fmtMoney(wynik.wplacony)}</dd>
          <dt>{wynik.doZaplaty > 0 ? 'Dopłata' : 'Nadpłata'}</dt><dd><b>{fmtMoney(wynik.doZaplaty > 0 ? wynik.doZaplaty : wynik.nadplata)}</b></dd>
        </dl>
        {uwagi.length > 0 && (
          <div className="warn">
            Sprawdź przed wysłaniem:
            <ul style={{ margin: '6px 0 0', paddingLeft: 18 }}>{uwagi.map((u) => <li key={u}>{u}</li>)}</ul>
          </div>
        )}
        <Field label={`Przychód z zeznania za ${rokPrzychodu}`} hint={`Zastępuje podpis. Przepisz go z zeznania złożonego w ${rokPrzychodu + 1} roku. Wpisz 0, jeśli go nie było.`}>
          <input type="number" min={0} step="any" value={przychod} disabled={zajete} onChange={(e) => setPrzychod(e.target.value)} />
        </Field>
        <label className="inline">
          <input type="checkbox" checked={zgoda} disabled={zajete} onChange={(e) => setZgoda(e.target.checked)} />
          Kwoty są poprawne i chcę złożyć {dane.korekta ? 'korektę' : 'to zeznanie'}. Po wysłaniu zmienię je tylko korektą.
        </label>
        {blad && <div className="err-box" role="alert">{blad}</div>}
      </div>
    </Modal>
  );
}
