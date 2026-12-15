const test = require('node:test');
const assert = require('node:assert/strict');
const { mailbox, message } = require('./gas.cjs');

test('mail and Triage pages respect exact date boundaries, cursor and excluded folders', () => {
  const { app, users, labels } = mailbox([
    message('a', { date: 9999 }), message('b', { date: 10000 }),
    message('c', { date: 19999 }), message('d', { date: 20000 }),
    message('e', { date: 12345, labels: ['Label_9'] }),
    ...['DRAFT', 'SENT', 'TRASH', 'SPAM'].map((label, i) =>
      message(String(i), { date: 12345, labels: [label] })),
  ]);
  labels.push({ name: 'triage', id: 'Label_9' });
  const list = users.Messages.list;
  users.Messages.list = (user, options) => {
    assert.equal(options.pageToken, 'page2');
    assert.match(options.q, /after:9 before:20/);
    return { ...list(), nextPageToken: 'page3' };
  };
  const page = app.readPage(10000, 20000, 'page2');
  assert.equal(page.next, 'page3');
  assert.deepEqual(Array.from(page.items, row => row.id), ['b', 'c']);
  const triage = app.readTriagePage(10000, 20000, 'page2');
  assert.deepEqual(Array.from(triage.items, row => row.id), ['e']);
});

test('sender lookup matches the normalized address and preserves message metadata', () => {
  const { app } = mailbox([
    message('a', {
      from: '"Ewa" <EWA+news@Example.ORG>', subject: '', date: 10000,
      headers: { 'Message-ID': '<mail@example.org>', 'List-Unsubscribe': '<mailto:list@example.org>' },
      labels: ['CATEGORY_PROMOTIONS', 'STARRED'],
    }),
    message('b', { from: 'Ewa <ewa@example.org>' }),
  ]);
  assert.deepEqual(structuredClone(app.readSenderPage('ewa+news@example.org').items), [{
    id: 'a', threadId: 'thread-a', messageId: 'mail@example.org', name: 'Ewa',
    email: 'ewa+news@example.org', subject: '(bez tematu)', date: 10000, bytes: 512,
    newsletter: true, promotions: true, starred: true, triage: false,
  }]);
  assert.throws(() => app.readSenderPage('bad address'), /adres/);
});

test('attachment search applies size and folder constraints and returns only IDs', () => {
  const { app, users } = mailbox();
  users.Messages.list = (user, options) => {
    assert.match(options.q, / label:Triage has:attachment larger:5M/);
    assert.equal(options.pageToken, 'cursor');
    return { messages: [{ id: 'a' }, { id: 'b' }], nextPageToken: 'next' };
  };
  assert.deepEqual(structuredClone(app.listAttachmentIds(1000, 2000, 5, true, 'cursor')),
    { ids: ['a', 'b'], next: 'next' });
  assert.throws(() => app.listAttachmentIds(1000, 2000, 3, true), /próg/);
  assert.throws(() => app.readPage(2000, 2000), /okres/);
});

test('history merges events, deduplicates IDs and separates vanished messages', () => {
  const { app, users } = mailbox([message('a'), message('b', { labels: ['TRASH'] })]);
  const event = id => ({ message: { id } });
  users.History.list = (user, options) => {
    assert.equal(options.startHistoryId, '100');
    assert.equal(options.pageToken, 'cursor');
    return {
      historyId: '105', nextPageToken: 'next',
      history: [
        { messagesAdded: [event('a')], messagesDeleted: [event('c')] },
        { labelsAdded: [event('b')], labelsRemoved: [event('a'), event('d')] },
      ],
    };
  };
  const history = app.changeHistory('100', 'cursor');
  assert.deepEqual(structuredClone(history), { ids: ['a', 'c', 'b', 'd'], next: 'next', historyId: '105' });
  const changes = app.readChanged(history.ids);
  assert.deepEqual(Array.from(changes.items, row => row.id), ['a']);
  assert.deepEqual([...changes.removed], ['c', 'b', 'd']);
  assert.throws(() => app.readChanged(Array(26).fill('a')), /lista/);
});

test('only missing history triggers a rebuild, transient failures propagate and unlock', () => {
  const { app, users, lock } = mailbox();
  users.History.list = () => { throw new Error('404'); };
  assert.equal(app.changeHistory('10').expired, true);
  users.History.list = () => { throw new Error('429 quota'); };
  assert.throws(() => app.changeHistory('10'), /429/);
  assert.equal(lock.held, false);
});
