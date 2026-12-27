// The right-click menu of the window: cut, copy and paste where text can be, and nothing elsewhere.
// Chromium draws none in an app window of its own.
import type { ContextMenuParams, MenuItemConstructorOptions } from 'electron';

/** What a right click offers there, in the words of the app's language; empty shows no menu. */
export function textMenu(
  at: Pick<ContextMenuParams, 'isEditable' | 'selectionText'> & {
    readonly editFlags: Pick<ContextMenuParams['editFlags'], 'canCut' | 'canCopy' | 'canPaste'>;
  },
): MenuItemConstructorOptions[] {
  const { canCut, canCopy, canPaste } = at.editFlags;
  if (at.isEditable) {
    return [
      { role: 'cut', label: 'Potong', enabled: canCut },
      { role: 'copy', label: 'Salin', enabled: canCopy },
      { role: 'paste', label: 'Tempel', enabled: canPaste },
    ];
  }
  return at.selectionText.trim() === '' ? [] : [{ role: 'copy', label: 'Salin' }];
}
