import assert from 'node:assert/strict';
import { test } from 'node:test';
import { priceAbove, priceBelow } from './priceStep';

test('steps by the fourth significant digit', () => {
  assert.equal(priceAbove(858_200_000), 858_300_000);
  assert.equal(priceBelow(858_200_000), 858_100_000);
  assert.equal(priceAbove(4411), 4412);
  assert.equal(priceBelow(4.41), 4.4);
});

test('a price with more digits moves to the next valid one', () => {
  assert.equal(priceAbove(123_456), 123_500);
  assert.equal(priceBelow(123_456), 123_400);
});

test('the step changes at a power of ten', () => {
  assert.equal(priceBelow(100_000_000), 99_990_000);
  assert.equal(priceAbove(99_990_000), 100_000_000);
  assert.equal(priceAbove(100_000_000), 100_100_000);
});

test('never goes under 0.01', () => {
  assert.equal(priceBelow(0.01), 0.01);
  assert.equal(priceAbove(0.01), 0.02);
});
