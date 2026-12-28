import { type JSX } from 'react';
import type { TaxpayerSettings } from '../../src-shared/tax/types.js';
import { nieogloszoneDla } from '../../src-shared/tax/zus.js';

export function StawkiNieogloszone({ rok, settings }: { rok: number; settings: TaxpayerSettings }): JSX.Element | null {
  const lista = nieogloszoneDla(settings, rok);
  if (lista.length === 0) return null;
  return (
    <div className="info" style={{ marginBottom: 16 }}>
      <b>Część kwot na {rok} liczymy po stawkach z {Math.min(...lista.map((n) => n.zRoku))} roku</b>
      {lista.map((n) => <div key={n.klucz}>{n.opis}</div>)}
    </div>
  );
}
