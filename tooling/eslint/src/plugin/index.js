import boundaries from './rules/boundaries.js';
import canonicalJsonInAppliers from './rules/canonical-json-in-appliers.js';
import commandsInHooks from './rules/commands-in-hooks.js';
import desktopProcesses from './rules/desktop-processes.js';
import evenChips from './rules/even-chips.js';
import noClockInHandlers from './rules/no-clock-in-handlers.js';
import noCutText from './rules/no-cut-text.js';
import noExcuseComments from './rules/no-excuse-comments.js';
import noFloatMoney from './rules/no-float-money.js';
import noHardcodedStrings from './rules/no-hardcoded-strings.js';
import noLegacyUploadApi from './rules/no-legacy-upload-api.js';
import noMediaColumnUpdate from './rules/no-media-column-update.js';
import noOpTableUpdate from './rules/no-op-table-update.js';
import hiddenInPlace from './rules/hidden-in-place.js';
import noRowDivider from './rules/no-row-divider.js';
import noTextInView from './rules/no-text-in-view.js';
import numericToken from './rules/numeric-token.js';
import singleChoiceControl from './rules/single-choice-control.js';
import openThroughSeam from './rules/open-through-seam.js';
import permissionModulePrefix from './rules/permission-module-prefix.js';
import reactOnlyInTsx from './rules/react-only-in-tsx.js';
import refusalsInRules from './rules/refusals-in-rules.js';
import runtimeEmissionAllowlist from './rules/runtime-emission-allowlist.js';
import scrollInEffect from './rules/scroll-in-effect.js';
import testStoreDay from './rules/test-store-day.js';
const plugin = {
  meta: {
    name: 'eslint-plugin-bolusi',
    version: '0.0.0',
  },
  rules: {
    boundaries,
    'canonical-json-in-appliers': canonicalJsonInAppliers,
    'commands-in-hooks': commandsInHooks,
    'no-cut-text': noCutText,
    'desktop-processes': desktopProcesses,
    'even-chips': evenChips,
    'no-excuse-comments': noExcuseComments,
    'no-float-money': noFloatMoney,
    'no-hardcoded-strings': noHardcodedStrings,
    'no-legacy-upload-api': noLegacyUploadApi,
    'no-media-column-update': noMediaColumnUpdate,
    'no-op-table-update': noOpTableUpdate,
    'hidden-in-place': hiddenInPlace,
    'no-row-divider': noRowDivider,
    'no-text-in-view': noTextInView,
    'numeric-token': numericToken,
    'single-choice-control': singleChoiceControl,
    'open-through-seam': openThroughSeam,
    'permission-module-prefix': permissionModulePrefix,
    'react-only-in-tsx': reactOnlyInTsx,
    'refusals-in-rules': refusalsInRules,
    'no-clock-in-handlers': noClockInHandlers,
    'runtime-emission-allowlist': runtimeEmissionAllowlist,
    'scroll-in-effect': scrollInEffect,
    'test-store-day': testStoreDay,
  },
};
export default plugin;
