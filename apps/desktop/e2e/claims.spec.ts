// Supplier warranty claims on the PC: why a part broke is asked when it goes into Rusak (moved
// from stock, or put back from a servisan), a supplier's warranty days, "Siap diklaim" above the
// returns and the return it starts, how a return travels, and the reminders in Perlu dicek. Each
// step is checked against the layout rules at the counter sizes. Screenshots go to
// e2e/artifacts/claims/.
import { mkdtempSync } from 'node:fs';
import { tmpdir } from 'node:os';
import path from 'node:path';

import {
  _electron as electron,
  expect,
  test,
  type ElectronApplication,
  type Page,
} from '@playwright/test';

import { expectCleanLayout } from '@bolusi/test-support/layout-audit';
import { desktopType, themeVariables } from '@bolusi/ui-web/theme';

import { openAttentionKind } from './attention-kind.js';
import { navButton, openPlace, toBoard } from './sidebar.js';
import { shoot } from './shoot.js';

const DATA_DIR = mkdtempSync(path.join(tmpdir(), 'bolusi-e2e-'));
const ARTIFACTS = path.join(import.meta.dirname, 'artifacts', 'claims');
const LADDER = Object.values(desktopType).map((style) => style.size);
const INSTALLED = process.env['BOLUSI_E2E_EXECUTABLE'];

let app: ElectronApplication;
let page: Page;

test.afterEach(async () => {
  await app
    .evaluate(({ app: electronApp }) => setImmediate(() => electronApp.exit(0)))
    .catch(() => undefined);
  await app.close().catch(() => undefined);
});

async function check(name: string): Promise<void> {
  await page.waitForTimeout(250);
  await shoot(page, { path: path.join(ARTIFACTS, `${name}.png`) });
  await expectCleanLayout(
    page,
    {
      ladder: LADDER,
      fontScale: 1,
      minTarget: 24,
      primaryFill: themeVariables()['--b-primary'] ?? '',
      skip: [],
    },
    name,
  );
}

/** Closes the dialog on show, dropping what was typed into it. */
async function leave(testId: string): Promise<void> {
  await page.getByTestId(testId).getByRole('button', { name: 'Kembali', exact: true }).click();
  const discard = page.getByRole('button', { name: /^Keluar$/ });
  // The question comes only when something was filled in.
  await discard.click({ timeout: 1500 }).catch(() => undefined);
  await expect(page.getByTestId(testId)).toHaveCount(0);
}

async function toBelanja(): Promise<void> {
  await openPlace(page, 'Barang');
  await navButton(page, 'Belanja').first().click();
}

for (const [width, height] of [
  [1024, 520],
  [1366, 768],
] as const) {
  test(`supplier claims at ${String(width)}×${String(height)}`, async () => {
    test.setTimeout(120_000);
    const env = { ...process.env, BOLUSI_DESKTOP_DEMO: '1', BOLUSI_DESKTOP_DATA_DIR: DATA_DIR };
    const args = ['--no-sandbox'];
    app = await electron.launch(
      INSTALLED === undefined
        ? { args: [...args, `${import.meta.dirname}/..`], env }
        : { executablePath: INSTALLED, args, env },
    );
    page = await app.firstWindow();
    page.on('dialog', (dialog) => void dialog.dismiss().catch(() => undefined));
    await page.setViewportSize({ width, height });
    await toBoard(page);
    await page.evaluate(() => window.localStorage.clear());
    await page.reload();
    await toBoard(page);
    const size = `${String(width)}x${String(height)}`;
    await page.getByTestId('desktop.person').click();
    await page.getByRole('menuitem', { name: 'Andi Pratama' }).click();

    // Perlu dicek, where an owner opens: both reminders, each a kind of its own.
    await expect(page.getByTestId('repair.desk.attention')).toBeVisible();
    await openAttentionKind(page, /Klaim garansi supplier/);
    await check(`attention-claim-soon-${size}`);
    // A row opens its supplier's parts on Retur, and "Kembali" returns to the list.
    await page.getByTestId('repair.desk.attention').getByRole('row').nth(1).click();
    await expect(page.getByTestId('purchasing.desk.claimGroup')).toBeVisible();
    await check(`attention-claims-of-supplier-${size}`);
    await page.getByTestId('purchasing.desk.claimGroup.close').click();
    await page.getByTestId('desktop.backTo').click();
    await openAttentionKind(page, /Retur belum dijawab/);
    await check(`attention-unanswered-${size}`);

    // Moving stock to Rusak asks whose fault it was.
    await page.getByTestId('nav.parts').first().click();
    await page.getByTestId('inventory.desk.parts').getByRole('row').nth(1).click();
    await page.getByTestId('inventory.desk.part.more').click();
    await page.getByTestId('inventory.desk.part.toRusak').click();
    // The button waits, saying what is missing: first the cause, then the reason.
    const move = page.getByTestId('inventory.desk.toRusak').getByRole('button', {
      name: 'Pindahkan',
      exact: true,
    });
    await expect(move).toBeDisabled();
    await expect(page.getByText('Pilih penyebab rusak dulu.')).toBeVisible();
    await check(`to-rusak-empty-${size}`);
    await page.getByTestId('inventory.desk.toRusak.cause.supplier').click();
    await expect(page.getByText('Tulis alasan dulu.')).toBeVisible();
    await check(`to-rusak-cause-${size}`);
    await leave('inventory.desk.toRusak');

    // A part put back damaged from a servisan asks the same.
    await page.getByTestId('nav.repair').click();
    await page.getByText('Maria Kogoya').click();
    await page.getByTestId('repair.desk.ticket.parts.take').click();
    await page.getByTestId('inventory.desk.take.search').fill('LCD KW');
    await page
      .locator('[data-testid^="inventory.desk.take.choice."]', { hasText: 'KW' })
      .first()
      .click();
    await page.getByTestId('inventory.desk.take.submit').click();
    // Cancelling the servisan names the part still out first.
    await expect(page.locator('[data-testid^="repair.desk.ticket.parts.putBack."]')).toBeVisible();
    await page.getByTestId('repair.desk.ticket.more').click();
    await page.getByRole('menuitem', { name: 'Batalkan servisan' }).click();
    await expect(page.getByTestId('repair.desk.cancel.partsOut')).toContainText('LCD Oppo A16');
    await check(`cancel-parts-out-${size}`);
    await leave('repair.desk.cancel');
    await page.locator('[data-testid^="repair.desk.ticket.parts.putBack."]').first().click();
    await page
      .getByTestId('inventory.desk.putBack.condition')
      .getByRole('radio', { name: 'Rusak', exact: true })
      .click();
    await expect(page.getByTestId('inventory.desk.putBack.cause')).toBeVisible();
    await check(`putback-cause-empty-${size}`);
    await page.getByTestId('inventory.desk.putBack.cause.store').click();
    await check(`putback-cause-store-${size}`);
    await leave('inventory.desk.putBack');

    // A supplier's warranty days.
    await toBelanja();
    await page.getByTestId('purchasing.desk.views.suppliers').click();
    await page
      .getByRole('row', { name: /Sumber Jaya/ })
      .first()
      .click();
    await page.getByTestId('purchasing.desk.supplier.edit').click();
    await page.getByTestId('purchasing.desk.supplierForm.warranty').scrollIntoViewIfNeeded();
    await check(`supplier-warranty-days-${size}`);
    await page.keyboard.press('Escape');
    await page.keyboard.press('Escape');

    // Siap diklaim above the returns, one supplier's lots, and the return they start.
    await page.getByTestId('purchasing.desk.views.returns').click();
    await expect(page.getByTestId('purchasing.desk.claims')).toBeVisible();
    await check(`returns-with-claims-${size}`);
    // Two suppliers show; "Lihat semua" lists them all, those past their warranty last.
    await page.getByTestId('purchasing.desk.claims.all').click();
    await expect(page.getByTestId('purchasing.desk.claims.list')).toBeVisible();
    await check(`claims-all-${size}`);
    await page.keyboard.press('Escape');
    await page.getByTestId('purchasing.desk.claims.sup-1').click();
    await expect(page.getByTestId('purchasing.desk.claimGroup')).toBeVisible();
    await check(`claims-supplier-${size}`);
    await page.getByTestId('purchasing.desk.claimGroup.send').click();
    await expect(page.getByTestId('purchasing.desk.returnForm.reason')).toBeVisible();
    await check(`return-prefilled-${size}`);
    await leave('purchasing.desk.returnForm');

    // A return on its way: courier, resi and what the shipping cost.
    await page
      .getByRole('row', { name: /Klaim garansi/ })
      .first()
      .click();
    await expect(page.getByTestId('purchasing.desk.return.shipping')).toContainText('JNE');
    await check(`return-shipping-${size}`);
    await page.getByTestId('purchasing.desk.return.shipping.edit').click();
    await check(`shipping-dialog-${size}`);
    await leave('purchasing.desk.shipping');

    // A new return pays its shipping from a drawer: the resi's photo first.
    await page.getByTestId('purchasing.desk.claims.sup-1').click();
    await page.getByTestId('purchasing.desk.claimGroup.send').click();
    await page
      .getByTestId('purchasing.desk.returnForm')
      .getByRole('button', { name: 'Kirim retur', exact: true })
      .click();
    await expect(page.getByTestId('purchasing.desk.returnForm')).toHaveCount(0);
    await page.getByTestId('purchasing.desk.return.shipping.edit').click();
    await page.getByTestId('purchasing.desk.shipping.courier').fill('JNE');
    await page.getByTestId('purchasing.desk.shipping.cost').fill('45000');
    await expect(page.getByText('Ambil foto resi sebagai bukti ongkir.').first()).toBeVisible();
    await check(`shipping-pay-needs-photo-${size}`);
    await page.getByTestId('purchasing.desk.shipping.photo').click();
    await expect(page.getByText('Ambil foto resi sebagai bukti ongkir.')).toHaveCount(0);
    await check(`shipping-pay-ready-${size}`);
  });
}
