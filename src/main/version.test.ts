import { test } from 'node:test';
import assert from 'node:assert/strict';
import { isNewer } from './version.ts';

test('isNewer compares versions numerically', () => {
  assert.equal(isNewer('0.3.0', '0.2.0'), true);
  assert.equal(isNewer('0.10.0', '0.9.9'), true);
  assert.equal(isNewer('0.2.0', '0.2.0'), false);
  assert.equal(isNewer('0.1.3', '0.2.0'), false);
});
