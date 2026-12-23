import { RuleTester } from 'eslint';
import { describe, it } from 'vitest';

import rule from './no-text-in-view.js';

RuleTester.describe = describe;
RuleTester.it = it;
RuleTester.itOnly = it.only;

const tester = new RuleTester({
  languageOptions: {
    ecmaVersion: 2022,
    sourceType: 'module',
    parserOptions: { ecmaFeatures: { jsx: true } },
  },
});
const errors = [{ messageId: 'text' }];

tester.run('no-text-in-view', rule, {
  valid: [
    { code: `const el = <View>\n  <Text>{name}</Text>\n</View>;` },
    { code: `const el = <View><Text>{count}{' '}</Text></View>;` },
    { code: `const el = <View>{rows.map(draw)}</View>;` },
    { code: `const el = <View><>\n  <Row />\n</></View>;` },
  ],
  invalid: [
    { code: `const el = <View>\n  {' '}\n  <Row />\n</View>;`, errors },
    { code: `const el = <View> <Row /></View>;`, errors },
    { code: `const el = <Animated.View>·</Animated.View>;`, errors },
    { code: 'const el = <Pressable>{`${count}`}</Pressable>;', errors },
    { code: `const el = <View><>{' '}</></View>;`, errors },
  ],
});
