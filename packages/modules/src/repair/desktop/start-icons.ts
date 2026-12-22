// Mulai's pictures that Lucide does not have, drawn on its 24 px grid with its line, so the PC shows
// the same three pictures as the phone: a phone coming in, a phone going back, and the cash register.
import { createLucideIcon } from 'lucide-react';

const PHONE: [string, Record<string, string>] = [
  'rect',
  { width: '14', height: '20', x: '5', y: '2', rx: '2', key: 'phone' },
];

export const ReceivePhone = createLucideIcon('receive-phone', [
  PHONE,
  ['path', { d: 'M12 7v8', key: 'shaft' }],
  ['path', { d: 'm9 12 3 3 3-3', key: 'head' }],
]);

export const HandPhone = createLucideIcon('hand-phone', [
  PHONE,
  ['path', { d: 'm9 12.5 2 2 4-4.5', key: 'check' }],
]);

export const CashRegister = createLucideIcon('cash-register', [
  ['rect', { width: '8', height: '4', x: '4', y: '2', rx: '1', key: 'display' }],
  ['path', { d: 'M8 6v3', key: 'post' }],
  ['path', { d: 'M5 9h14l2 7H3Z', key: 'keys' }],
  ['rect', { width: '20', height: '6', x: '2', y: '16', rx: '1', key: 'drawer' }],
  ['path', { d: 'M8 12.5h.01M12 12.5h.01M16 12.5h.01', key: 'dots' }],
  ['path', { d: 'M10 19h4', key: 'handle' }],
]);
