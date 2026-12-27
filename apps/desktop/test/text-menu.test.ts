// @vitest-environment node
import { describe, expect, it } from 'vitest';

import { textMenu } from '../src/main/text-menu.js';

const all = { canCut: true, canCopy: true, canPaste: true };

describe('the right-click menu', () => {
  it('edits in a field, copies selected text, and shows nothing elsewhere', () => {
    expect(
      textMenu({
        isEditable: true,
        selectionText: '',
        editFlags: { canCut: false, canCopy: false, canPaste: true },
      }).map((item) => [item.role, item.enabled]),
    ).toEqual([
      ['cut', false],
      ['copy', false],
      ['paste', true],
    ]);
    expect(
      textMenu({ isEditable: false, selectionText: 'J-K7Q-0042', editFlags: all }).map(
        (item) => item.role,
      ),
    ).toEqual(['copy']);
    expect(textMenu({ isEditable: false, selectionText: ' ', editFlags: all })).toEqual([]);
  });
});
