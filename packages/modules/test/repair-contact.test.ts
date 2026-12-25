import { describe, expect, test } from 'vitest';

import {
  imeiInput,
  imeiInvalid,
  imeisIn,
  imeisInPrint,
  normalizeImei,
  normalizePhone,
  phoneInvalid,
  sameCustomer,
} from '../src/repair/contact.js';
import { emptyIntakeDraft, stepProblems } from '../src/repair/flows.js';

describe('customer phone numbers', () => {
  test('are stored one way however they were typed', () => {
    for (const typed of [
      '0812-3456-7890',
      '081234567890',
      '812 3456 7890',
      '+62 812 3456 7890',
      '62812-3456-7890',
      '+62 0812 3456 7890',
      '0062 812 3456 7890',
    ]) {
      expect(normalizePhone(typed)).toBe('081234567890');
    }
    expect(normalizePhone('+61 412 345 678')).toBe('+61412345678');
    expect(normalizePhone('(0967) 531 234')).toBe('0967531234');
    expect(normalizePhone('   ')).toBeNull();
  });

  test('that cannot be dialled are caught', () => {
    for (const typed of ['0812345', '081234567', '08123456789012345', '12345678', '+1 555 0100']) {
      expect(phoneInvalid(typed), typed).toBe(true);
    }
    for (const typed of ['', '0812-3456-7890', '0967 531234', '0951 32154', '+61 412 345 678']) {
      expect(phoneInvalid(typed)).toBe(false);
    }
  });

  test('name the same customer only with the same name and number', () => {
    const yohanis = { name: 'Yohanis Wenda', phone: '0812-4455-6677' };
    expect(sameCustomer(yohanis, { name: 'yohanis  wenda ', phone: '+6281244556677' })).toBe(true);
    expect(sameCustomer(yohanis, { name: 'Mama Wenda', phone: '081244556677' })).toBe(false);
    expect(sameCustomer({ ...yohanis, phone: null }, { ...yohanis, phone: null })).toBe(false);
  });
});

describe('IMEI', () => {
  test('is 15 digits whose last is the Luhn check digit', () => {
    expect(imeiInvalid('')).toBe(false);
    expect(imeiInvalid('356789104455660')).toBe(false);
    expect(imeiInvalid('35678910-445566-0')).toBe(false);
    // One digit wrong, two swapped, one short.
    expect(imeiInvalid('356789104455661')).toBe(true);
    expect(imeiInvalid('356789104455606')).toBe(true);
    expect(imeiInvalid('35678910445566')).toBe(true);
    expect(normalizeImei('35678910 4455660')).toBe('356789104455660');
  });

  test('is found in a scanned code with words, labels and other numbers around it', () => {
    expect(imeisIn('356789104455660')).toEqual(['356789104455660']);
    // A dual-SIM box's QR code, the label's own digit right beside the number.
    expect(imeisIn('IMEI1:356789104455660;IMEI2:351234567890124')).toEqual([
      '356789104455660',
      '351234567890124',
    ]);
    expect(imeisIn('IMEI1 356789104455660 IMEI2 351234567890124')).toEqual([
      '356789104455660',
      '351234567890124',
    ]);
    expect(imeisIn('IMEI 35 678910 445566 0')).toEqual(['356789104455660']);
    expect(imeisIn('IMEI1 35 100000 079190 0')).toEqual(['351000000791900']);
    // A serial number, a price and a 15-digit run that fails the check are not IMEIs.
    expect(imeisIn('S/N R58M12ABCDE Rp 2.499.000 356789104455661')).toEqual([]);
    // The same IMEI twice (barcode and text) is one.
    expect(imeisIn('356789104455660 356789104455660')).toEqual(['356789104455660']);
  });

  test('is found in text read off a box, line by line, IMEI 1 first', () => {
    expect(
      imeisInPrint([
        'Galaxy A15 SM-A155F/DS',
        'IMEI 1: 356789104455660',
        'IMEI 2: 35 123456 789012 4',
        'S/N: R58M12ABCDE',
      ]),
    ).toEqual(['356789104455660', '351234567890124']);
    // Letters read in place of digits inside a long run of digits count as those digits.
    expect(imeisInPrint(['IMEI1:35678910445566O'])).toEqual(['356789104455660']);
    expect(imeisInPrint(['IMEI 35l234S67890I24'])).toEqual(['351234567890124']);
    // Digits split over two lines are never joined into one IMEI.
    expect(imeisInPrint(['IMEI 3567891044', '55660'])).toEqual([]);
    // A misread digit fails the check digit instead of filling a wrong IMEI.
    expect(imeisInPrint(['IMEI 356789104455668'])).toEqual([]);
    // A label before grouped digits stays a label: its letters never join the IMEI.
    expect(imeisInPrint(['IMEI 35 100000 079190 0'])).toEqual(['351000000791900']);
    expect(imeisInPrint(['IMEI1 35 100000 079190 0'])).toEqual(['351000000791900']);
    expect(imeisInPrint(['IMEI 2 35 100000 079190 0'])).toEqual(['351000000791900']);
    // A number on a line labelled IMEI, or under one, comes before other numbers on the box.
    expect(imeisInPrint(['EAN 356789104455660', 'IMEI', '351234567890124'])).toEqual([
      '351234567890124',
      '356789104455660',
    ]);
    // Words with few digits keep their letters: no IMEI is made from a model name.
    expect(imeisInPrint(['SOLD BOX 1', 'Model: SM-A155F'])).toEqual([]);
  });

  test('the field keeps the IMEI pasted with words around it', () => {
    expect(imeiInput('IMEI:356789104455660')).toBe('356789104455660');
    expect(imeiInput('IMEI1 356789104455660')).toBe('356789104455660');
    expect(imeiInput('IMEI: 356789104455660')).toBe('356789104455660');
    // Typing by hand keeps what was typed, grouping included, and drops letters.
    expect(imeiInput('3567 8910')).toBe('3567 8910');
    expect(imeiInput('35678910-445566-0')).toBe('35678910-445566-0');
    expect(imeiInput('35a6')).toBe('356');
    // A digit too many is shown as typed, to be fixed by the person, never trimmed to fit.
    expect(imeiInput('3567891044556601')).toBe('3567891044556601');
    // A second scan into the same field takes the first one's place.
    expect(imeiInput('356789104455660351234567890124')).toBe('351234567890124');
    // Two IMEIs leave the choice to the person: nothing is picked for them.
    expect(imeiInput('356789104455660 351234567890124')).toBe('356789104455660 351234567890124');
  });
});

describe('intake problems', () => {
  test('point at a wrong phone number and a wrong IMEI', () => {
    const draft = emptyIntakeDraft();
    const options = { photoAngles: [], checks: [], accessories: [], repairTypes: [], readyBy: [] };
    const customer = { kind: 'new' as const, name: 'Yohanis', phone: '0812' };
    expect(stepProblems({ ...draft, customer }, 'customer', options as never)).toEqual([
      'customerPhone',
    ]);
    const device = { ...draft.device, brand: 'Samsung', model: 'A14', imei: '1234' };
    expect(stepProblems({ ...draft, device }, 'device', options as never)).toEqual(['deviceImei']);
  });
});
