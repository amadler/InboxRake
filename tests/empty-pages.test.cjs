const test = require('node:test');
const assert = require('node:assert/strict');
const { mailbox } = require('./gas.cjs');

const cases = [
  ['Poczta', app => app.readPage(1000, 2000), { items: [], next: '' }],
  ['Triage', app => app.readTriagePage(1000, 2000), { items: [], next: '' }],
  ['Historia nadawcy', app => app.readSenderPage('anna@example.org'), { items: [], next: '' }],
  ['Załączniki', app => app.listAttachmentIds(1000, 2000, 5, false), { ids: [], next: '' }],
  ['Subskrypcje', app => app.scanSubscriptionPage(1000, 2000, 'current'), { items: [], scanned: 0, next: '' }],
];

for (const [name, read, expected] of cases) {
  test(name + ' — pusta odpowiedź Gmaila kończy stronicowanie', () => {
    const { app, users } = mailbox();
    for (const page of [null, {}, { resultSizeEstimate: 0 }, { messages: null }]) {
      users.Messages.list = () => page;
      assert.deepEqual(structuredClone(read(app)), expected);
    }
    users.Messages.list = () => ({ nextPageToken: 'next' });
    assert.equal(read(app).next, 'next');
    users.Messages.list = () => { throw new Error('Gmail unavailable'); };
    assert.throws(() => read(app), /Gmail unavailable/);
  });
}
