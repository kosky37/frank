import { useState, type JSX } from 'react';
import { api, bladApi } from '../lib/api.js';
import { formatDataPL } from '../lib/format.js';
import { plikBase64, ustawStatusKsef, useKsef, waznoscCertyfikatu } from '../lib/ksef.js';
import { useStore } from '../lib/store.js';
import { Badge, Field, toast } from './ui.js';

export function KsefCertyfikat({ onZapisano }: { onZapisano: () => Promise<void> }): JSX.Element {
  const { settings } = useStore();
  const { certyfikat } = useKsef();
  const [edycja, setEdycja] = useState(false);
  const [plik, setPlik] = useState<File | null>(null);
  const [klucz, setKlucz] = useState<File | null>(null);
  const [haslo, setHaslo] = useState('');
  const [busy, setBusy] = useState(false);
  const [blad, setBlad] = useState('');
  const formularz = edycja || !certyfikat;
  const waznosc = certyfikat && waznoscCertyfikatu(certyfikat);
  const nipFirmy = (settings.firmaNip ?? '').replace(/\D/g, '');

  function zamknij(): void {
    setEdycja(false);
    setPlik(null);
    setKlucz(null);
    setHaslo('');
    setBlad('');
  }

  async function zapisz(): Promise<void> {
    if (!plik) return;
    setBusy(true);
    setBlad('');
    try {
      ustawStatusKsef(await api.ksef.zapiszCertyfikat({
        certyfikat: await plikBase64(plik),
        klucz: klucz ? await plikBase64(klucz) : null,
        haslo,
      }));
      zamknij();
      await onZapisano();
    } catch (e) {
      setBlad(bladApi(e));
    } finally {
      setBusy(false);
    }
  }

  async function usun(): Promise<void> {
    if (!window.confirm(`Usunąć certyfikat KSeF z Franka? ${settings.ksefToken ? 'Frank będzie logował się tokenem.' : 'Wysyłka i odbiór faktur przestaną działać.'}`)) return;
    setBusy(true);
    try {
      ustawStatusKsef(await api.ksef.usunCertyfikat());
      toast('Usunięto certyfikat KSeF');
    } catch (e) {
      toast(bladApi(e), 'err');
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="form-section">
      <h4>Certyfikat KSeF {waznosc && <Badge tone={waznosc.tone}>{waznosc.tekst}</Badge>}</h4>
      {certyfikat && !edycja && (
        <>
          <dl className="dl">
            <dt>Ważny</dt><dd>{formatDataPL(certyfikat.waznyOd)} – {formatDataPL(certyfikat.waznyDo)}</dd>
            <dt>Wystawiony dla</dt><dd>{certyfikat.wlasciciel}</dd>
            <dt>Numer seryjny</dt><dd className="mono">{certyfikat.numerSeryjny}</dd>
            <dt>Dodany</dt><dd>{formatDataPL(certyfikat.dodano)}</dd>
          </dl>
          {waznosc?.tone !== 'green' && certyfikat.stan !== 'przyszly' && (
            <div className="warn">Pobierz nowy certyfikat w Aplikacji Podatnika KSeF i wgraj go tutaj.</div>
          )}
          {certyfikat.nip && nipFirmy && certyfikat.nip !== nipFirmy && (
            <div className="warn">Certyfikat jest na NIP {certyfikat.nip}, a firma ma {nipFirmy}. Zadziała tylko z uprawnieniami do tej firmy w KSeF.</div>
          )}
          <div className="btn-group">
            <button className="btn ghost" disabled={busy} onClick={() => setEdycja(true)}>Zmień certyfikat</button>
            <button className="btn ghost" disabled={busy} onClick={() => void usun()}>Usuń certyfikat</button>
          </div>
        </>
      )}
      {formularz && (
        <>
          <Field label="Plik certyfikatu" hint="Aplikacja Podatnika KSeF → certyfikat typu „uwierzytelnianie” (.crt, .pem albo .p12).">
            <input type="file" accept=".crt,.cer,.pem,.der,.p12,.pfx" onChange={(e) => setPlik(e.target.files?.[0] ?? null)} />
          </Field>
          <Field label="Plik klucza prywatnego" hint="Plik .key pobrany razem z certyfikatem. Przy .p12 zostaw puste.">
            <input type="file" accept=".key,.pem,.der" onChange={(e) => setKlucz(e.target.files?.[0] ?? null)} />
          </Field>
          <Field label="Hasło klucza" hint="Służy tylko do otwarcia pliku. Frank go nie zapisuje.">
            <input type="password" name="ksef-klucz-haslo" value={haslo} onChange={(e) => setHaslo(e.target.value)} autoComplete="new-password" />
          </Field>
          {blad && <div className="err-box">{blad}</div>}
          <div className="btn-group">
            <button className="btn" disabled={busy || !plik} onClick={() => void zapisz()}>{busy ? 'Zapisywanie…' : 'Zapisz certyfikat i sprawdź'}</button>
            {certyfikat && <button className="btn ghost" disabled={busy} onClick={zamknij}>Anuluj</button>}
          </div>
        </>
      )}
    </div>
  );
}
