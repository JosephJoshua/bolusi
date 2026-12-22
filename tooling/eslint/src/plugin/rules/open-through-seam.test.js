// The failing fixtures for bolusi/open-through-seam: each invalid case reports, each valid one does not.
import { RuleTester } from 'eslint';
import { describe, it } from 'vitest';

import rule from './open-through-seam.js';

RuleTester.describe = describe;
RuleTester.it = it;
RuleTester.itOnly = it.only;

const tester = new RuleTester({
  languageOptions: { ecmaVersion: 2022, sourceType: 'module' },
});

tester.run('open-through-seam', rule, {
  valid: ['openLink(url);', 'await shareText(message);', 'Linking.openSettings();', 'menu.open();'],
  invalid: [
    { code: "window.open(url, '_blank', 'noopener');", errors: [{ messageId: 'direct' }] },
    { code: 'await Linking.openURL(url);', errors: [{ messageId: 'direct' }] },
    { code: 'void Share.share({ message });', errors: [{ messageId: 'direct' }] },
  ],
});
