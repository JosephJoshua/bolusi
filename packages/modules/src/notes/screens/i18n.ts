// Module-owned translations share the app's i18n instance and fallback behavior.
import {
  moduleTranslator,
  registerModuleCatalog,
  type CatalogKey,
  type ModuleCatalogs,
  type ModuleCatalogTree,
} from '../../screen-kit/index.js';
import type catalog from '../i18n/id.json';

/** Every `notes.*` label, read from the shipped catalog. */
export type NotesKey = CatalogKey<'notes', typeof catalog>;

/** A shipped catalog locale tree, as the module JSON carries it. */
export type NotesCatalogTree = ModuleCatalogTree;

/** Translate a `notes.*` key (see `moduleTranslator`). */
export const tn = moduleTranslator<NotesKey>();

/** Merge the notes catalog into the shared i18n instance under the `notes` namespace. */
export function registerNotesCatalog(catalogs: ModuleCatalogs): void {
  registerModuleCatalog('notes', catalogs);
}
