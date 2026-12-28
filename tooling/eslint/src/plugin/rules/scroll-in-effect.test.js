import { RuleTester } from 'eslint';
import { describe, it } from 'vitest';

import rule from './scroll-in-effect.js';

RuleTester.describe = describe;
RuleTester.it = it;
RuleTester.itOnly = it.only;

const tester = new RuleTester({
  languageOptions: { ecmaVersion: 2022, sourceType: 'module' },
});

tester.run('scroll-in-effect', rule, {
  valid: [
    'useEffect(() => { box.current?.scrollIntoView(); }, []);',
    'useEffect(() => setTab("media"), [visit]);',
    'const show = () => box.scrollIntoView();',
  ],
  invalid: [
    'useEffect(() => box.scrollIntoView(), []);',
    'useEffect(() => box.current?.scrollIntoView?.({ block: "nearest" }), []);',
    'React.useLayoutEffect(() => list.scrollTo({ top: 0 }), []);',
  ].map((code) => ({ code, errors: [{ messageId: 'returned' }] })),
});
