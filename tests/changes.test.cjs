const test = require('node:test');
const assert = require('node:assert/strict');
const { mailbox, message } = require('./gas.cjs');

const entry = (id, extra) => ({ id, sender: 'anna@example.org', group: 'Pozostałe', ...extra });
const protectedGroup = 'Chronione i oznaczone gwiazdką';

for (const [action, word, wrong, scenario] of [
  ['trash', 'delete', 'triage', 'OCH-02 @smoke Kosz wymaga zgody i słowa delete dla chronionej poczty'],
  ['triage', 'triage', 'delete', 'OCH-03 @smoke Triage wymaga zgody i słowa triage dla chronionej poczty'],
]) {
  test(scenario, () => {
    const { app, writes, labels } = mailbox([
      message('a', { subject: 'Faktura za maj' }), message('b', { labels: ['STARRED'] }),
    ]);
    const entries = ['a', 'b'].map(id => entry(id, { group: protectedGroup }));
    assert.equal(app.changeSelection(action, entries, word).skipped, 2);
    const allowed = entries.map(row => ({ ...row, allowProtected: true }));
    for (const phrase of ['', wrong, word.toUpperCase()]) {
      assert.throws(() => app.changeSelection(action, allowed, phrase), new RegExp(word));
    }
    assert.deepEqual(writes, []);
    assert.deepEqual(labels, []);
    assert.deepEqual([...app.changeSelection(action, allowed, word).changed], ['a', 'b']);
    assert.deepEqual(writes.flatMap(write => write.ids ?? write.id), ['a', 'b']);
  });
}

test('AKC-01 @smoke Nieprawidłowa partia nie zmienia poczty', () => {
  const { app, writes } = mailbox([message('a')]);
  for (const rows of [[], [null], [entry('a!')], Array(41).fill(entry('a'))]) {
    assert.throws(() => app.changeSelection('trash', rows), /Niepoprawna/);
  }
  assert.throws(() => app.changeSelection('delete', [entry('a')]), /Niepoprawna/);
  assert.deepEqual(writes, []);
});

test('AKC-02 @smoke Kosz pomija duplikaty oraz nieaktualne i niedostępne pozycje', () => {
  const { app, writes } = mailbox([
    message('a'), message('b', { from: 'bob@example.org' }),
    message('c', { labels: ['CATEGORY_PROMOTIONS'] }), message('d', { subject: 'New login' }),
    message('e', { labels: ['SPAM'] }),
  ]);
  const rows = ['a', 'a', 'b', 'c', 'd', 'e', 'f'].map(id => entry(id));
  assert.deepEqual(structuredClone(app.changeSelection('trash', rows)), {
    changed: ['a'], skipped: 6, unavailable: ['e', 'f'], alreadyTriaged: [],
  });
  assert.deepEqual(writes, [{ action: 'trash', user: 'me', id: 'a' }]);
});

test('TRI-01 Triage zachowuje pozostałe etykiety i pomija odłożone wiadomości', () => {
  const { app, labels, writes, mail } = mailbox([
    message('a', { labels: ['INBOX', 'Work'] }), message('b'), message('c'),
  ]);
  app.changeSelection('triage', [entry('a'), entry('b')]);
  const result = app.changeSelection('triage', [entry('b'), entry('c')]);
  assert.deepEqual([...result.alreadyTriaged], ['b']);
  assert.deepEqual(labels, [{ name: 'Triage', id: 'Label_1' }]);
  assert.deepEqual(writes, [['a', 'b'], ['c']].map(ids => ({
    action: 'batchModify', user: 'me', ids, addLabelIds: ['Label_1'], removeLabelIds: ['INBOX'],
  })));
  assert.deepEqual(mail.get('a').labelIds, ['Work', 'Label_1']);
});

test('AKC-03 Błąd zatrzymuje partię i zachowuje wynik wykonanych zmian', () => {
  const { app, users, writes, lock } = mailbox(['a', 'b', 'c'].map(id => message(id)));
  const attempts = [];
  const trash = users.Messages.trash;
  users.Messages.trash = (user, id) => {
    attempts.push(id);
    if (id === 'b') throw new Error('quota');
    trash(user, id);
  };
  const result = app.changeSelection('trash', ['a', 'b', 'c'].map(id => entry(id)));
  assert.equal(result.failed, 'quota');
  assert.deepEqual([...result.changed], ['a']);
  assert.deepEqual(attempts, ['a', 'b']);
  assert.equal(writes.length, 1);
  assert.equal(lock.held, false);
});

test('AKC-05 @smoke Zajęta blokada lub wyczerpany budżet odracza zapis', () => {
  const { app, lock, writes } = mailbox([message('a')]);
  let now = 100000;
  app.Date = { now: () => now };
  const move = () => app.changeSelection('trash', [entry('a')]);
  lock.held = true;
  assert.equal(move().wait, 1500);
  assert.equal(lock.held, true);
  lock.held = false;
  for (let i = 0; i < 9; i++) assert.ok(app.readPage(1, 2).items);
  now += 64000;
  assert.equal(move().wait, 1000);
  assert.equal(lock.held, false);
  assert.deepEqual(writes, []);
  now += 1000;
  assert.deepEqual([...move().changed], ['a']);
  assert.equal(writes.length, 1);
});
