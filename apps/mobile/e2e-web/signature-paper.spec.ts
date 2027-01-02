// A customer who signed on paper: the box finds the signature in the photo, the corners move it, and
// what comes out is shown before it is saved.
import { expect, shoot, test } from './qa';

test('the signature is found in the photo, and the box can be moved and the photo turned', async ({
  page,
}) => {
  await page.goto('/?screen=signature&state=paper');
  const save = page.getByTestId('signature-paper-save');
  await expect(save).toBeEnabled();
  const result = page.getByTestId('signature-paper-result').locator('img').last();
  const first = await result.getAttribute('src');
  await shoot(page, 'signature-paper', 'found');

  const box = (await page.getByTestId('signature-paper-box').boundingBox())!;
  await page.mouse.move(box.x + box.width * 0.4, box.y + box.height * 0.52);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width * 0.35, box.y + box.height * 0.5, { steps: 6 });
  await expect(save).toBeDisabled();
  await page.mouse.up();
  await expect(save).toBeEnabled();
  await expect(result).not.toHaveAttribute('src', first!);
  await expect(page.getByText('Terpotong. Besarkan kotak.')).toBeVisible();
  await shoot(page, 'signature-paper', 'moved');

  const moved = await result.getAttribute('src');
  await page.getByTestId('signature-paper-turn').click();
  await expect(result).not.toHaveAttribute('src', moved!);
});

test('paper with no signature, and a photo that cannot be read, say what to do', async ({
  page,
}) => {
  await page.goto('/?screen=signature&state=paperBlank');
  await expect(page.getByTestId('signature-paper-none')).toBeVisible();
  await expect(page.getByTestId('signature-paper-save')).toBeDisabled();
  await shoot(page, 'signature-paper', 'blank');
  await page.goto('/?screen=signature&state=paperFailed');
  await expect(page.getByTestId('signature-paper-failed')).toBeVisible();
  await shoot(page, 'signature-paper', 'failed');
  await page.goto('/?screen=signature&state=ready');
  await expect(page.getByTestId('signature-from-paper')).toBeVisible();
  await shoot(page, 'signature-paper', 'pad');
});
