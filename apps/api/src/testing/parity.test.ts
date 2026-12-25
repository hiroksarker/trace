import assert from 'node:assert/strict';
import { test } from 'node:test';
import { cell, csv } from './parity.js';

test('CSV cells are quoted when they hold commas, quotes or new lines', () => {
  assert.equal(cell('plain'), 'plain');
  assert.equal(cell('a, b'), '"a, b"');
  assert.equal(cell('say "hi"'), '"say ""hi"""');
  assert.equal(cell('1. one\n2. two'), '"1. one\n2. two"');
  assert.equal(cell(null), '');
  assert.equal(cell(42), '42');
});

test('CSV cells that a spreadsheet would run as a formula get a leading quote', () => {
  assert.equal(cell('=HYPERLINK("x")'), `"'=HYPERLINK(""x"")"`);
  assert.equal(cell('+1'), "'+1");
  assert.equal(cell('-rm'), "'-rm");
  assert.equal(cell('@SUM(A1)'), "'@SUM(A1)");
});

test('CSV rows end with CRLF', () => {
  assert.equal(csv([['ID', 'Title'], ['WEB-TC-1', 'Pay, then ship']]), 'ID,Title\r\nWEB-TC-1,"Pay, then ship"\r\n');
});
