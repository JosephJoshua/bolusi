/**
 * The layout check itself: a page that starts moving between its two calls into the page is read
 * at its settled colours. A real screen does this when a timer makes its buttons active again.
 */
import { expect, test, type Page } from '@playwright/test';

import { expectCleanLayout } from '@bolusi/test-support/layout-audit';

test('a button turning active as the check starts is read at its settled colour', async ({
  page,
}) => {
  await page.setContent(`<!doctype html>
    <style>
      button { font-size: 16px; padding: 16px; background: #fff; color: #18181b; transition: color 0.15s }
      button:disabled { color: #85858e }
    </style>
    <button disabled>Cocok</button>`);
  let calls = 0;
  await expectCleanLayout(
    {
      evaluate: async (fn, arg) => {
        const answer = await page.evaluate(fn as never, arg as never);
        calls += 1;
        // Settled, and only then active again.
        if (calls === 1) {
          await page.evaluate(() => {
            document.querySelector('button')!.disabled = false;
          });
        }
        return answer as never;
      },
    },
    { ladder: [16], fontScale: 1, minTarget: 24 },
  );
});

// A text button's words stand 8 px in from its unseen box. `above` is the text over its row.
const rowUnder = (above: string, row: string) => `<!doctype html>
  <style>
    body { margin: 0; padding: 16px; width: 328px; font: 16px Arial; color: #18181b }
    button { font: inherit; color: #1d4ed8; background: none; border: 0; padding: 12px 8px; width: 90px; text-align: right }
    .row { display: flex; align-items: center; justify-content: space-between; ${row} }
  </style>
  <div>${above}<div class="row"><span>DP</span><button>Ubah</button></div></div>`;
const audit = (page: Page) =>
  expectCleanLayout(page, { ladder: [16], fontScale: 1, minTarget: 24 });

test('a text button standing short of the edge its column shares is refused', async ({ page }) => {
  await page.setContent(rowUnder('<div style="text-align: right">Rp 650.000</div>', ''));
  await expect(audit(page)).rejects.toThrow(/edge-missed/);
});

test('words on the left that happen to end where the button does make no column', async ({
  page,
}) => {
  await page.setContent(
    rowUnder(
      '<div><span style="display: inline-block; letter-spacing: 0">Sisa bayar</span></div>',
      'width: max-content',
    ),
  );
  // The row is exactly as wide as the words above it.
  await page.evaluate(() => {
    const words = document.querySelector('span')!.getBoundingClientRect().width;
    const row = document.querySelector<HTMLElement>('.row')!;
    row.style.width = `${String(words)}px`;
    row.querySelector('button')!.style.width = '50px';
  });
  await audit(page);
});

test('buttons gathered at the end of a line may start under anything, one at its start may not', async ({
  page,
}) => {
  const gathered = (justify: string) =>
    rowUnder('<div><span id="above">hari</span></div>', `justify-content: ${justify}`).replace(
      '<span>DP</span><button>Ubah</button>',
      '<div><button style="text-align: left">Batal</button><button>Simpan</button></div>',
    );
  const lineUp = () =>
    page.evaluate(() => {
      const above = document.querySelector<HTMLElement>('#above')!;
      const start = document.querySelector('button')!.getBoundingClientRect().left;
      above.style.marginLeft = `${String(start - above.getBoundingClientRect().left)}px`;
    });
  await page.setContent(gathered('flex-end'));
  await lineUp();
  await audit(page);
  await page.setContent(gathered('flex-start'));
  await lineUp();
  await expect(audit(page)).rejects.toThrow(/edge-missed/);
});

test('a button whose words end on the edge may start under anything', async ({ page }) => {
  await page.setContent(
    rowUnder('<div><span id="above">Stok 2</span></div>', '').replace(
      '<button>Ubah</button>',
      '<div><button style="text-align: left; width: auto; margin-right: -8px">Tidak jadi</button></div>',
    ),
  );
  // Words over it that happen to start where its unseen box does.
  await page.evaluate(() => {
    const above = document.querySelector<HTMLElement>('#above')!;
    const box = document.querySelector('button')!.getBoundingClientRect();
    above.style.marginLeft = `${String(box.left - above.getBoundingClientRect().left)}px`;
  });
  await audit(page);
});

// A field 40 px high in a scrolling region, and a button of 36 px standing right of it.
const fieldBeside = (bar: string) => `<!doctype html>
  <style>
    body { margin: 0; font: 16px Arial; color: #18181b }
    .pane { height: 200px; width: 328px; overflow-y: auto; position: relative }
    input { box-sizing: border-box; width: 120px; height: 40px; font: inherit; color: inherit; border: 1px solid #71717a; margin: 20px 0 600px 16px; display: block }
    .bar { ${bar}; padding-left: 146px }
    button { height: 36px; width: 100px; padding: 0; border-radius: 6px; font: inherit; border: 1px solid #71717a; background: #fff; color: inherit }
  </style>
  <div class="pane"><input value="08.00"><div class="bar"><button>Simpan</button></div></div>`;

test('a button beside a field of another height is refused, one on a pinned bar over it is not', async ({
  page,
}) => {
  await page.setContent(fieldBeside('position: absolute; top: 22px; left: 0'));
  await expect(audit(page)).rejects.toThrow(/uneven-heights/);
  // The field slides under the bar as the region scrolls: they only happen to be level.
  await page.setContent(fieldBeside('position: sticky; bottom: 142px; width: 100px'));
  await audit(page);
});

const auditTitled = (page: Page) =>
  expectCleanLayout(page, { ladder: [14, 16, 18], fontScale: 1, minTarget: 24 });

// A title with a muted line under it, then a row whose own padding holds its words away from both.
const titledRows = (noteBottom: number, rowTop: number, row = 'Kas Laci') => `<!doctype html>
  <style>
    * { box-sizing: border-box; margin: 0 }
    body { font: 16px/24px Arial; color: #18181b; padding: 24px 16px }
    h2 { font-size: 18px }
    .note { font-size: 14px; line-height: 20px; color: #52525b; margin-top: 20px; margin-bottom: ${String(noteBottom)}px }
    .row { min-height: 48px; padding-top: ${String(rowTop)}px }
  </style>
  <h2>Transfer</h2><p class="note">Dihitung dari catatan bank</p><div class="row"><span>${row}</span></div>`;

test('a muted line as far from its title as from the row under it is refused', async ({ page }) => {
  await page.setContent(titledRows(4, 16));
  await expect(auditTitled(page)).rejects.toThrow(/note-adrift/);
  // Close to what follows it, by its words or by the edge of the box they stand in.
  await page.setContent(titledRows(4, 4));
  await auditTitled(page);
  await page.setContent(
    titledRows(8, 0, '<div style="border: 1px solid #71717a; padding: 16px">Kas Laci</div>'),
  );
  await auditTitled(page);
  // Right under its title.
  await page.setContent(titledRows(4, 16).replace('margin-top: 20px', 'margin-top: 2px'));
  await auditTitled(page);
});

test('a question at the other side from its choice is refused, over its start it is not', async ({
  page,
}) => {
  const asked = (align: string) =>
    `<body style="margin: 24px; width: 300px; font: 16px/24px Arial; color: #18181b">
      <p class="question" style="margin: 0; text-align: ${align}">Dibayar dengan</p>
      <div><button style="font: inherit; padding: 12px">Tunai</button><button style="font: inherit; padding: 12px">QRIS</button></div>
    </body>`;
  await page.setContent(asked('right'));
  await expect(audit(page)).rejects.toThrow(/question-adrift/);
  await page.setContent(asked('left'));
  await audit(page);
});

test('rows a few pixels in from their title are refused, one led by an icon is not', async ({
  page,
}) => {
  const rows = (row: string) => `<!doctype html>
    <style>
      body { margin: 0; font: 16px/24px Arial; color: #18181b; padding: 24px 16px }
      h2 { margin: 0; font-size: 18px }
    </style>
    <h2>Penghitungan</h2>${row}`;
  await page.setContent(rows('<div style="padding-left: 16px">Lembar hitung</div>'));
  await expect(auditTitled(page)).rejects.toThrow(/title-offset/);
  await page.setContent(rows('<div>Lembar hitung</div>'));
  await auditTitled(page);
  await page.setContent(
    rows(
      '<div style="display: flex"><i aria-hidden="true" style="width: 20px"></i><span>Lembar hitung</span></div>',
    ),
  );
  await auditTitled(page);
  // A word in bold inside a sentence is no title.
  await page.setContent(
    '<body style="margin: 24px; font: 18px/24px Arial">Buka <b>Barang</b>, lalu Belanja.<p style="margin: 8px 0 0 16px">Tekan Retur baru</p></body>',
  );
  await auditTitled(page);
});
