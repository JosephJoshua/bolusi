import { expect, test } from 'vitest';

import { fitTabs } from './Tabs.js';

const TABS = [
  { value: 'a', width: 100 },
  { value: 'b', width: 100 },
  { value: 'c', width: 100 },
  { value: 'd', width: 40 },
];

test('every tab stays in sight while there is room', () => {
  expect(fitTabs(TABS, 'a', 412)).toEqual({ waiting: [], spare: 0 });
});

test('from the first one that does not fit, tabs wait in the menu in their own order', () => {
  // d alone would fit, but jumping over c would put the tabs out of order.
  expect(fitTabs(TABS, 'a', 300)).toEqual({ waiting: ['c', 'd'], spare: 76 });
});

test('the chosen tab is always in sight, in place of one before it', () => {
  expect(fitTabs(TABS, 'c', 300)).toEqual({ waiting: ['b', 'd'], spare: 76 });
  expect(fitTabs(TABS, 'c', 60)).toEqual({ waiting: ['a', 'b', 'd'], spare: 0 });
});
