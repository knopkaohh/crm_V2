import assert from 'assert';
import { isDragStatus, parsePrice, parseQuoteItems, parseQuotePrices, parseResultNote, quoteTotal } from './custom-quote';

const draft = parseQuoteItems([
  { name: '  Жаккард  ', quantity: '500', specification: '  40×20, черный  ' },
  { name: 'Силикон', quantity: 100, specification: '' },
]);
assert.equal(draft.ok, true);
if (draft.ok) {
  assert.deepEqual(draft.items[0], {
    name: 'Жаккард',
    quantity: 500,
    specification: '40×20, черный',
  });
  assert.equal(draft.items[1].specification, '');
}

assert.equal(parseQuoteItems([]).ok, false);
assert.equal(parseQuoteItems([{ name: '', quantity: 1, specification: '' }]).ok, false);
assert.equal(parseQuoteItems([{ name: 'Бирка', quantity: 0, specification: '' }]).ok, false);
assert.equal(parseQuoteItems([{ name: 'Бирка', quantity: 1.5, specification: '' }]).ok, false);

assert.equal(parsePrice('1 500,50'), 1500.5);
assert.equal(parsePrice(0), 0);
assert.equal(parsePrice(-1), null);
assert.equal(parsePrice(''), null);

const prices = parseQuotePrices(
  [
    { id: 'b', price: '10' },
    { id: 'a', price: 20.5 },
  ],
  ['a', 'b'],
);
assert.equal(prices.ok, true);
if (prices.ok) {
  assert.deepEqual(prices.items, [
    { id: 'a', price: 20.5 },
    { id: 'b', price: 10 },
  ]);
}
assert.equal(parseQuotePrices([{ id: 'a', price: 1 }], ['a', 'b']).ok, false);
assert.equal(quoteTotal([20.5, 10]), 30.5);
assert.equal(quoteTotal([20.5, null]), null);
assert.equal(isDragStatus('DONE'), false);
assert.equal(isDragStatus('IN_CALCULATION'), true);

const note = parseResultNote('  Срок 10 дней  ');
assert.equal(note.ok, true);
if (note.ok) assert.equal(note.note, 'Срок 10 дней');
const emptyNote = parseResultNote('   ');
assert.equal(emptyNote.ok && emptyNote.note, null);
assert.equal(parseResultNote(null).ok, true);
assert.equal(parseResultNote(12).ok, false);
assert.equal(parseResultNote('а'.repeat(4001)).ok, false);

console.log('custom-quote tests passed');
