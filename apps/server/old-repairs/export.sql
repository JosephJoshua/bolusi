-- One store's servisan from the system PSC and Otto used before Bolusi, a JSON line each, as
-- `import-old-repairs` reads them (docs/production.md, "Old servisan"). It only reads. Customers'
-- phone passcodes (kata_sandi_pola) and IMEIs are left out on purpose: nothing in Bolusi needs them.
--
--   psql "<one store's database>" -X -q -At -v ON_ERROR_STOP=1 -f export.sql > store.jsonl
BEGIN TRANSACTION ISOLATION LEVEL REPEATABLE READ, READ ONLY;
SELECT json_build_object(
  'number', s.nomor_nota::text,
  'enteredAt', floor(extract(epoch FROM s.tanggal) * 1000)::bigint,
  'returnedAt', floor(extract(epoch FROM s.tanggal_pengambilan) * 1000)::bigint,
  'status', s.status::text,
  'customerName', coalesce(s.nama_pelanggan, ''),
  'phone', coalesce(s.no_hp, ''),
  'device', coalesce(s.tipe_hp, ''),
  'repair', coalesce(s.kerusakan, ''),
  'condition', coalesce(s.kondisi_hp, ''),
  'note', coalesce(s.isi_konfirmasi, ''),
  'technician', coalesce(t.nama, ''),
  'takenBy', coalesce(p.nama, ''),
  'price', round(s.total_biaya)::bigint,
  'downPayment', round(s.dp)::bigint,
  'parts', coalesce(
    (SELECT json_agg(json_build_object('name', coalesce(b.nama, ''), 'cost', round(b.harga)::bigint)
                     ORDER BY b.id)
       FROM sparepart b WHERE b.nomor_nota = s.nomor_nota),
    '[]'::json)
)
FROM servisan s
LEFT JOIN teknisi t ON t.id = s.id_teknisi
LEFT JOIN sales p ON p.id = s.id_sales
ORDER BY s.nomor_nota;
COMMIT;
