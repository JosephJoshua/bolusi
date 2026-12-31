// The sign for a store's counter (docs/product-scope.md, "Servisan staff did not record"): customers
// are told to ask for their slip, and one who got none scans the code to tell the owner.
import type { PrintDocument } from '@bolusi/core';
import type { MissedRepairs } from '@bolusi/schemas';
import { encode } from 'uqr';

import { tn } from './i18n.js';
import { reportLink } from './report-link.js';

export type SignStore = MissedRepairs['stores'][number];

export function reportSign(store: SignStore, site: string, code: string): PrintDocument {
  const url = reportLink(site, code);
  // M recovers 15% of the code: a sign on a counter gets scratched and splashed.
  const { data } = encode(url, { ecc: 'M', border: 0 });
  return {
    look: 'sign',
    jobName: tn('repair.missed.sign.job', { store: store.printedName }),
    header: {
      name: store.printedName,
      lines: store.address === '' ? [] : [store.address],
      logo: null,
    },
    title: tn('repair.missed.sign.heading'),
    reference: '',
    meta: [],
    blocks: [{ kind: 'paragraph', text: tn('repair.missed.sign.rule') }],
    aside: [],
    closing: [],
    link: {
      modules: data,
      title: tn('repair.missed.sign.ask'),
      address: url.replace(/^https?:\/\//, ''),
    },
    copies: [],
  };
}
