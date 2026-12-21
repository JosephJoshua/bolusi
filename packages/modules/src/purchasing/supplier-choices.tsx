// The business's suppliers by name, for a form of another place that picks one (Barang's "Pesan
// dari"): empty where Belanja is not wired beside it or this person may not read suppliers.
import { useEffect, useState } from 'react';

import { INVENTORY_PERMISSION } from '../inventory/constants.js';
import { useOptionalPurchasingRuntime } from './runtime.js';

export interface SupplierChoice {
  readonly id: string;
  readonly name: string;
}

/** The suppliers not taken off the list, read once; empty until read. */
export function useSupplierChoices(): readonly SupplierChoice[] {
  const runtime = useOptionalPurchasingRuntime();
  const [rows, setRows] = useState<readonly SupplierChoice[]>([]);
  useEffect(() => {
    if (runtime === null || !runtime.hasPermission(INVENTORY_PERMISSION.receive)) return;
    let live = true;
    void runtime
      .query('listSuppliers', {})
      .then((page) => {
        if (live) setRows(page.rows.map((row) => ({ id: row.id, name: row.name })));
      })
      .catch(() => undefined);
    return () => {
      live = false;
    };
  }, [runtime]);
  return rows;
}
