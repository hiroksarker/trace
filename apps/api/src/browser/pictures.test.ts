import assert from 'node:assert/strict';
import { test } from 'node:test';
import { readAreas } from './pictures.service.js';

test('reads where a picture changed, and nothing that is not a box', () => {
  assert.deepEqual(readAreas('0,16,320,48;10,20,5,5'), [{ x: 0, y: 16, width: 320, height: 48 }, { x: 10, y: 20, width: 5, height: 5 }]);
  assert.deepEqual(readAreas(''), []);
  assert.deepEqual(readAreas('1,2,3;a,b,c,d;0,0,0,9;-1,0,5,5;1,1,1e9,1'), []);
});
