import { test } from 'node:test';
import assert from 'node:assert/strict';
import { itemKey, cleanItems, pctChange, priceAlerts, alertText } from './items.js';

test('itemKey uses the item code when there is one', () => {
  assert.equal(itemKey('GFS', '123456', 'Cheese Mozz Shred'), 'gfs|#123456');
  assert.equal(itemKey('GFS', ' 123456 ', 'anything else'), 'gfs|#123456');
});

test('itemKey without a code ignores case, punctuation and extra spaces', () => {
  const a = itemKey('Capri', '', 'Mozzarella, Whole-Milk  5 LB');
  const b = itemKey('capri', '', 'mozzarella whole milk 5 lb');
  assert.equal(a, b);
  assert.equal(a, 'capri|mozzarella whole milk 5 lb');
  assert.equal(itemKey('Capri', '', 'Oil 5.5 gal'), 'capri|oil 5.5 gal');
});

test('the same description from two vendors is two different items', () => {
  assert.notEqual(itemKey('GFS', '', 'Flour 50 lb'), itemKey('Warehouse', '', 'Flour 50 lb'));
});

test('cleanItems fills a missing unit price and drops empty rows', () => {
  const out = cleanItems('Capri', [
    { description: 'Mozzarella 5 lb', item_code: '', quantity: 4, unit: 'case', unit_price: 0, line_total: 95 },
    { description: '', quantity: 1, unit_price: 3, line_total: 3 },
    { description: 'Fuel surcharge', quantity: 0, unit_price: 0, line_total: 0 },
  ]);
  assert.equal(out.length, 1);
  assert.equal(out[0].unit_price, 23.75);
  assert.equal(out[0].item_key, 'capri|mozzarella 5 lb');
});

test('pctChange rounds to one decimal', () => {
  assert.equal(pctChange(21.4, 23.75), 11);
  assert.equal(pctChange(10, 9), -10);
  assert.equal(pctChange(0, 5), 0);
});

test('priceAlerts flags changes of 5% or more, either way, biggest impact first', () => {
  const items = cleanItems('Capri', [
    { description: 'Mozzarella 5 lb', quantity: 10, unit_price: 23.75, line_total: 237.5 },
    { description: 'Ricotta 3 lb', quantity: 2, unit_price: 10.2, line_total: 20.4 },   // +2%: no alert
    { description: 'Parmesan 5 lb', quantity: 3, unit_price: 38, line_total: 114 },     // -5%: alert
    { description: 'Provolone 6 lb', quantity: 1, unit_price: 30, line_total: 30 },     // never bought: no alert
  ]);
  const last = {
    'capri|mozzarella 5 lb': 21.4,
    'capri|ricotta 3 lb': 10,
    'capri|parmesan 5 lb': 40,
  };
  const alerts = priceAlerts(items, last);
  assert.deepEqual(alerts.map((a) => a.description), ['Mozzarella 5 lb', 'Parmesan 5 lb']);
  assert.equal(alerts[0].pct_change, 11);
  assert.equal(alerts[0].impact, 23.5);
  assert.equal(alerts[1].pct_change, -5);
  assert.equal(alerts[1].impact, -6);
  assert.equal(alertText(alerts[0]), 'Mozzarella 5 lb: $21.40 → $23.75 (+11.0%)');
});

test('priceAlerts compares an item only once per invoice', () => {
  const items = cleanItems('GFS', [
    { description: 'Flour', item_code: '77', quantity: 1, unit_price: 20 },
    { description: 'Flour', item_code: '77', quantity: 1, unit_price: 20 },
  ]);
  assert.equal(priceAlerts(items, { 'gfs|#77': 18 }).length, 1);
});
