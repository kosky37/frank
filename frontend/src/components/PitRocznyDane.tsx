import { useState, type JSX } from 'react';
import type { CelDarowizny, Darowizna, RodzajZwolnienia, WejsciePit28 } from '../../src-shared/tax/pit28.js';
import { fmtMoney } from '../lib/format.js';
import type { AdresZamieszkania, DanePitRoczne } from '../lib/pitRoczny.js';
import { Field, Icon } from './ui.js';

type Zmien = (zmiana: Partial<DanePitRoczne>) => void;

type PoleKwoty = {
  [K in keyof DanePitRoczne]-?: DanePitRoczne[K] extends number | undefined ? K : never;
}[keyof DanePitRoczne];

function Kwota({ label, hint, pole, dane, zmien, z }: {
  label: string; hint?: string; pole: PoleKwoty; dane: DanePitRoczne; zmien: Zmien; z?: number;
}): JSX.Element {
  return (
    <Field label={label} hint={hint}>
      <input
        type="number"
        min={0}
        step="0.01"
        value={(dane[pole] as number | undefined) ?? ''}
        placeholder={z !== undefined ? z.toFixed(2) : '0.00'}
        onChange={(e) => zmien({ [pole]: e.target.value === '' ? undefined : Math.max(0, Number(e.target.value)) })}
      />
    </Field>
  );
}

function Sekcja({ tytul, wypelnione, id, children }: { tytul: string; wypelnione: boolean; id?: string; children: JSX.Element }): JSX.Element {
  const [otwarta, setOtwarta] = useState(wypelnione);
  return (
    <details className="more" id={id} open={otwarta} onToggle={(e) => setOtwarta(e.currentTarget.open)}>
      <summary><Icon name="chevronRight" size={14} /> {tytul}</summary>
      {children}
    </details>
  );
}

const CELE: { id: CelDarowizny; label: string }[] = [
  { id: 'opp', label: 'Organizacja pożytku publicznego' },
  { id: 'kult', label: 'Kult religijny' },
  { id: 'krew', label: 'Krwiodawstwo' },
  { id: 'ksztalcenie', label: 'Kształcenie zawodowe' },
  { id: 'palac', label: 'Odbudowa Pałacu Saskiego' },
  { id: 'koscielna', label: 'Kościelna działalność charytatywna' },
];

export function SkladkiIWplaty({ dane, zmien, ksiega, ryczalt }: {
  dane: DanePitRoczne; zmien: Zmien; ksiega: Pick<WejsciePit28, 'rok' | 'spoleczne' | 'zdrowotna' | 'wplacone'>; ryczalt: boolean;
}): JSX.Element {
  return (
    <div className="form-grid fill">
      <Kwota
        label="Składki społeczne zapłacone w roku" pole="spoleczne" dane={dane} zmien={zmien} z={ksiega.spoleczne}
        hint={`Frank policzył ${fmtMoney(ksiega.spoleczne)}: przelewy ze stycznia–grudnia ${ksiega.rok}.`}
      />
      <Kwota
        label="Składka zdrowotna zapłacona w roku" pole="zdrowotna" dane={dane} zmien={zmien} z={ksiega.zdrowotna}
        hint={`Frank policzył ${fmtMoney(ksiega.zdrowotna)}, razem z roczną dopłatą. ${ryczalt ? 'Odliczasz połowę.' : 'Odliczenie zależy od formy opodatkowania.'}`}
      />
      <Kwota
        label={ryczalt ? 'Wpłacony ryczałt' : 'Wpłacone zaliczki'} pole="wplacone" dane={dane} zmien={zmien} z={ksiega.wplacone}
        hint={`Z księgi roku: ${fmtMoney(ksiega.wplacone)}. Wpisz inną kwotę, jeśli przelewy były inne.`}
      />
    </div>
  );
}

export function DaneDodatkowe({ dane, zmien }: { dane: DanePitRoczne; zmien: Zmien }): JSX.Element {
  const darowizny = dane.darowizny ?? [];
  const zmienDarowizne = (i: number, z: Partial<Darowizna>): void =>
    zmien({ darowizny: darowizny.map((d, j) => (j === i ? { ...d, ...z } : d)) });
  const adres = dane.adres ?? {};
  const poleAdresu = (k: keyof AdresZamieszkania, label: string, hint?: string): JSX.Element => (
    <Field label={label} hint={hint}>
      <input value={adres[k] ?? ''} onChange={(e) => zmien({ adres: { ...adres, [k]: e.target.value } })} />
    </Field>
  );
  const p = { dane, zmien };
  return (
    <div className="stack">
      <Sekcja tytul="Adres zamieszkania (wymagany)" id="pit-adres" wypelnione={!!dane.adres}>
        <div className="form-grid fill">
          {poleAdresu('wojewodztwo', 'Województwo')}
          {poleAdresu('powiat', 'Powiat')}
          {poleAdresu('gmina', 'Gmina')}
          {poleAdresu('miejscowosc', 'Miejscowość')}
          {poleAdresu('kodPocztowy', 'Kod pocztowy', 'Na przykład 00-000.')}
          {poleAdresu('ulica', 'Ulica', 'Zostaw puste, jeśli nie ma ulic.')}
          {poleAdresu('nrDomu', 'Numer domu')}
          {poleAdresu('nrLokalu', 'Numer lokalu', 'Opcjonalnie.')}
        </div>
      </Sekcja>

      <Sekcja tytul="Inne przychody" wypelnione={!!(dane.najem85 || dane.najem125 || dane.produkty || dane.zwolnienieRodzaj)}>
        <div className="stack">
          <div className="form-grid fill">
            <Kwota label="Najem prywatny, stawka 8,5%" pole="najem85" {...p} hint="Przychód do 100 000 zł w roku." />
            <Kwota label="Najem prywatny, stawka 12,5%" pole="najem125" {...p} hint="Nadwyżka ponad 100 000 zł." />
            <Kwota label="Sprzedaż przetworzonych produktów (2%)" pole="produkty" {...p} hint="Produkty roślinne i zwierzęce z własnej uprawy lub hodowli." />
          </div>
          <div className="form-grid fill">
            <Field label="Zwolnienie z podatku">
              <select
                value={dane.zwolnienieRodzaj ?? ''}
                onChange={(e) => zmien({ zwolnienieRodzaj: (e.target.value || undefined) as RodzajZwolnienia | undefined })}
              >
                <option value="">brak</option>
                <option value="powrot">Ulga na powrót</option>
                <option value="rodzina">Ulga dla rodzin 4+</option>
                <option value="senior">Ulga dla pracujących seniorów</option>
              </select>
            </Field>
            {dane.zwolnienieRodzaj && <Kwota label="Zwolniony przychód" pole="zwolnienieKwota" {...p} hint="Najwyżej 85 528 zł. Kwota jest odejmowana od przychodu z faktur." />}
            {dane.zwolnienieRodzaj === 'rodzina' && (
              <Field label="PESEL dzieci" hint="Co najmniej czworo, oddzielone spacją. Zostają w Twojej bazie.">
                <input value={dane.dzieci ?? ''} onChange={(e) => zmien({ dzieci: e.target.value })} />
              </Field>
            )}
          </div>
        </div>
      </Sekcja>

      <Sekcja
        tytul="Ulgi i odliczenia"
        wypelnione={!!(dane.ikze || dane.termo || dane.rehabilitacja || dane.internet || dane.zwiazki || dane.zabytki || dane.zwrotSwiadczen || dane.inneKwota || dane.strata || dane.terminal)}
      >
        <div className="form-grid fill">
          <Kwota label="Wpłaty na IKZE" pole="ikze" {...p} hint="Limit przedsiębiorcy: 16 956 zł." />
          <Kwota label="Termomodernizacja" pole="termo" {...p} hint="Limit 53 000 zł na wszystkie lata." />
          <Kwota label="Ulga rehabilitacyjna" pole="rehabilitacja" {...p} />
          <Kwota label="Ulga internetowa" pole="internet" {...p} hint="Limit 760 zł, tylko przez dwa kolejne lata." />
          <Kwota label="Składki związkowe" pole="zwiazki" {...p} hint="Limit 840 zł." />
          <Kwota label="Ulga na zabytki" pole="zabytki" {...p} />
          <Kwota label="Zwrot nienależnych świadczeń" pole="zwrotSwiadczen" {...p} />
          <Kwota label="Strata z lat ubiegłych" pole="strata" {...p} hint="Część straty, którą odliczasz w tym roku." />
          <Kwota label="Terminal płatniczy" pole="terminal" {...p} hint="Zakup i obsługa, w granicach limitów ustawy." />
          <Field label="Inna ulga: nazwa">
            <input value={dane.inneNazwa ?? ''} onChange={(e) => zmien({ inneNazwa: e.target.value })} />
          </Field>
          <Kwota label="Inna ulga: kwota" pole="inneKwota" {...p} />
        </div>
      </Sekcja>

      <Sekcja tytul="Darowizny" wypelnione={darowizny.length > 0}>
        <div className="stack">
          <p className="muted" style={{ margin: 0 }}>Limit to 6% przychodu łącznie. Darowizny na kościelną działalność charytatywną są poza limitem.</p>
          {darowizny.map((d, i) => (
            <div key={i} className="row" style={{ alignItems: 'flex-end' }}>
              <Field label="Cel">
                <select value={d.cel} onChange={(e) => zmienDarowizne(i, { cel: e.target.value as CelDarowizny })}>
                  {CELE.map((c) => <option key={c.id} value={c.id}>{c.label}</option>)}
                </select>
              </Field>
              <Field label="Obdarowany"><input value={d.nazwa} onChange={(e) => zmienDarowizne(i, { nazwa: e.target.value })} /></Field>
              <Field label="KRS albo NIP"><input value={d.identyfikator} onChange={(e) => zmienDarowizne(i, { identyfikator: e.target.value })} /></Field>
              <Field label="Kwota">
                <input type="number" min={0} step="0.01" value={d.kwota || ''} onChange={(e) => zmienDarowizne(i, { kwota: Number(e.target.value) || 0 })} />
              </Field>
              <button className="btn ghost small icon-only" aria-label="Usuń darowiznę" title="Usuń darowiznę" onClick={() => zmien({ darowizny: darowizny.filter((_, j) => j !== i) })}>
                <Icon name="trash" size={16} />
              </button>
            </div>
          ))}
          <div>
            <button className="btn secondary small" onClick={() => zmien({ darowizny: [...darowizny, { cel: 'opp', nazwa: '', identyfikator: '', kraj: 'PL', kwota: 0 }] })}>
              <Icon name="plus" size={15} /> Dodaj darowiznę
            </button>
          </div>
        </div>
      </Sekcja>

      <Sekcja tytul="Złe długi i doliczenia" wypelnione={!!(dane.zwiekszenia || dane.zmniejszenia || dane.doliczenia || dane.zawieszenie || dane.zbycie)}>
        <div className="form-grid fill">
          <Kwota label="Złe długi: zmniejszenie przychodu" pole="zmniejszenia" {...p} hint="Klient nie zapłacił w 90 dni od terminu." />
          <Kwota label="Złe długi: zwiększenie przychodu" pole="zwiekszenia" {...p} hint="Klient zapłacił po odliczeniu albo to Ty nie płacisz ponad 90 dni." />
          <Kwota label="Doliczenia do podatku" pole="doliczenia" {...p} hint="Na przykład zwrot ulgi odliczonej wcześniej od podatku." />
          <Kwota label="Przychód w czasie zawieszenia" pole="zawieszenie" {...p} hint="Tylko informacja, jest już w przychodzie." />
          <Kwota label="Sprzedaż majątku firmy" pole="zbycie" {...p} hint="Tylko informacja, jest już w przychodzie." />
        </div>
      </Sekcja>

      <Sekcja tytul="1,5% podatku, kontakt, rachunek do zwrotu" wypelnione={!!(dane.oppKrs || dane.telefon || dane.email || dane.iban || dane.kdr)}>
        <div className="stack">
          <div className="form-grid fill">
            <Field label="1,5%: numer KRS organizacji"><input value={dane.oppKrs ?? ''} onChange={(e) => zmien({ oppKrs: e.target.value })} /></Field>
            <Field label="1,5%: cel szczegółowy" hint="Opcjonalnie."><input value={dane.oppCel ?? ''} onChange={(e) => zmien({ oppCel: e.target.value })} /></Field>
            <Field label="Rachunek do zwrotu nadpłaty" hint="Puste: urząd użyje rachunku, który już zna."><input value={dane.iban ?? ''} onChange={(e) => zmien({ iban: e.target.value })} /></Field>
            <Field label="Telefon" hint="Opcjonalnie."><input value={dane.telefon ?? ''} maxLength={16} onChange={(e) => zmien({ telefon: e.target.value })} /></Field>
            <Field label="E-mail" hint="Opcjonalnie."><input type="email" value={dane.email ?? ''} onChange={(e) => zmien({ email: e.target.value })} /></Field>
          </div>
          <label className="inline"><input type="checkbox" checked={!!dane.oppZgoda} onChange={(e) => zmien({ oppZgoda: e.target.checked })} /> Organizacja może poznać moje dane i kwotę 1,5%</label>
          <label className="inline"><input type="checkbox" checked={!!dane.kdr} onChange={(e) => zmien({ kdr: e.target.checked })} /> Mam ważną Kartę Dużej Rodziny</label>
        </div>
      </Sekcja>

      <Sekcja tytul="Korekta złożonego zeznania" wypelnione={!!dane.korekta}>
        <div className="stack">
          <label className="inline"><input type="checkbox" checked={!!dane.korekta} onChange={(e) => zmien({ korekta: e.target.checked })} /> To jest korekta zeznania, które już złożono</label>
          {dane.korekta && (
            <div className="form-grid-2">
              <Field label="Rodzaj korekty">
                <select value={dane.rodzajKorekty ?? 1} onChange={(e) => zmien({ rodzajKorekty: Number(e.target.value) === 2 ? 2 : 1 })}>
                  <option value={1}>zwykła (art. 81 Ordynacji podatkowej)</option>
                  <option value={2}>po kontroli (art. 81b § 1a Ordynacji podatkowej)</option>
                </select>
              </Field>
              <Field label="Uzasadnienie" hint={dane.rodzajKorekty === 2 ? 'Wymagane przy tym rodzaju korekty.' : 'Opcjonalnie.'}>
                <input value={dane.uzasadnienie ?? ''} onChange={(e) => zmien({ uzasadnienie: e.target.value })} />
              </Field>
            </div>
          )}
        </div>
      </Sekcja>
    </div>
  );
}
