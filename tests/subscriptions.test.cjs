const test = require('node:test');
const assert = require('node:assert/strict');
const { createHash, generateKeyPairSync, sign } = require('node:crypto');
const { mailbox, message } = require('./gas.cjs');

const mailto = '<mailto:stop@example.org?subject=unsubscribe&body=remove%20me>';
const endpoint = 'https://news.example.org/leave';
function newsletter(id, destination = mailto) {
  return message(id, { date: 1500, headers: {
    'List-Id': 'Weekly <weekly.example.org>',
    'List-Unsubscribe': destination,
    'List-Unsubscribe-Post': 'List-Unsubscribe=One-Click',
  } });
}

function preview(app, id = 'a') {
  const [candidate] = app.unsubscribeCandidates([id]).candidates;
  return app.prepareUnsubscribe(candidate.token);
}

test('SUB-01 Skanowanie rozpoznaje wydania tej samej listy i pomija Kosz', () => {
  const removed = newsletter('c');
  removed.labelIds = ['TRASH'];
  const { app, writes } = mailbox([newsletter('a'), newsletter('b', '<' + endpoint + '>'), removed, message('d', { date: 1500 })]);
  const page = app.scanSubscriptionPage(1000, 2000, 'current');
  assert.equal(page.scanned, 4);
  assert.deepEqual(Array.from(page.items, item => item.id), ['a', 'b']);
  assert.equal(page.items[0].name, 'Weekly');
  assert.equal(page.items[0].key, page.items[1].key);
  assert.deepEqual(writes, []);
});

test('SUB-02 @smoke Dwa podglądy jednej listy pozwalają wysłać tylko jedną prośbę', () => {
  const { app, writes } = mailbox([newsletter('a'), newsletter('b')]);
  const first = preview(app);
  const second = preview(app, 'b');
  assert.equal(first.method, 'mailto');
  assert.equal(first.destination, 'stop@example.org');
  assert.deepEqual(writes, []);
  assert.equal(app.executeUnsubscribe(first.job).status, 'sent');
  assert.equal(app.executeUnsubscribe(first.job).status, 'error');
  const duplicate = app.executeUnsubscribe(second.job);
  assert.equal(duplicate.duplicate, true);
  assert.equal(duplicate.status, 'sent');
  assert.equal(writes.length, 1);
  assert.match(writes[0].message, /^From: user@example.org\r\nTo: stop@example.org\r\nSubject: unsubscribe\r\n/);
  const body = writes[0].message.split('\r\n\r\n')[1];
  assert.equal(Buffer.from(body, 'base64').toString(), 'remove me');
  const [prior] = app.unsubscribeCandidates(['a']).candidates;
  assert.equal(prior.previous.status, 'sent');
  assert.equal(prior.token, undefined);
});

test('SUB-03 @smoke Niejednoznaczna instrukcja wymaga ręcznego działania, wygasły podgląd traci ważność', () => {
  const { app, cache, writes } = mailbox([newsletter('a', mailto + ', <mailto:other@example.org>')]);
  assert.deepEqual(structuredClone(preview(app)), { method: 'manual' });
  const [candidate] = app.unsubscribeCandidates(['a']).candidates;
  cache.clear();
  assert.throws(() => app.prepareUnsubscribe(candidate.token), /wygasł/);
  assert.deepEqual(writes, []);
});

test('SUB-04 @smoke Niepewny wynik wysyłki blokuje kolejną próbę', () => {
  const { app, users } = mailbox([newsletter('a')]);
  let attempts = 0;
  users.Messages.send = () => { attempts++; throw new Error('timeout'); };
  const first = preview(app);
  const second = preview(app);
  assert.equal(app.executeUnsubscribe(first.job).status, 'error');
  assert.equal(app.executeUnsubscribe(second.job).status, 'unchecked');
  assert.equal(attempts, 1);
});

// Generate a simple/simple DKIM fixture independently of the Apps Script verifier.
function signedNewsletter({ alterBody = false } = {}) {
  const item = newsletter('a', '<' + endpoint + '>, ' + mailto);
  const { publicKey, privateKey } = generateKeyPairSync('rsa', { modulusLength: 2048 });
  const key = publicKey.export({ type: 'spki', format: 'der' }).toString('base64');
  const body = 'Weekly news\r\n';
  const hash = createHash('sha256').update(body).digest('base64');
  const headers = item.payload.headers;
  const names = headers.map(({ name }) => name.toLowerCase()).join(':');
  const lines = headers.map(({ name, value }) => name + ': ' + value);
  lines.push('DKIM-Signature: v=1; a=rsa-sha256; d=example.org; s=test; h=' + names + '; bh=' + hash + '; b=');
  const data = lines.join('\r\n');
  const signature = sign('sha256', Buffer.from(data), privateKey).toString('base64');
  const raw = data + signature + '\r\n\r\n' + (alterBody ? 'Changed\r\n' : body);
  item.raw = Buffer.from(raw).toString('base64url');

  const { app, writes } = mailbox([item]);
  app.UrlFetchApp.fetch = (url, options) => {
    if (url === endpoint) {
      writes.push(structuredClone(options));
      return { getResponseCode: () => 204 };
    }
    const query = new URL(url).searchParams;
    const type = Number(query.get('type'));
    const record = {
      'test._domainkey.example.org:16': '"v=DKIM1; p=' + key + '"',
      'news.example.org:1': '93.184.216.34',
    }[query.get('name') + ':' + type];
    const Answer = record ? [{ type, data: record }] : [];
    return { getResponseCode: () => 200, getContentText: () => JSON.stringify({ Status: 0, Answer }) };
  };
  return { app, writes };
}

test('SUB-05 @smoke Zweryfikowana lista otrzymuje jedno żądanie po zatwierdzeniu', () => {
  const { app, writes } = signedNewsletter();
  const plan = preview(app);
  assert.equal(plan.method, 'one-click');
  assert.equal(plan.destination, 'news.example.org');
  assert.deepEqual(writes, []);
  assert.equal(app.executeUnsubscribe(plan.job).status, 'accepted');
  assert.equal(app.executeUnsubscribe(plan.job).status, 'error');
  assert.equal(writes.length, 1);
  assert.equal(writes[0].method, 'post');
  assert.equal(writes[0].payload, 'List-Unsubscribe=One-Click');
  assert.equal(writes[0].followRedirects, false);
  assert.equal(writes[0].validateHttpsCertificates, true);
});

test('SUB-06 @smoke Zmieniona treść wyklucza wypisanie jednym kliknięciem', () => {
  const { app, writes } = signedNewsletter({ alterBody: true });
  const plan = preview(app);
  assert.equal(plan.method, 'mailto');
  assert.equal(plan.destination, 'stop@example.org');
  assert.deepEqual(writes, []);
});

test('SUB-08 @smoke Brak potwierdzenia adresu przed wysyłką zatrzymuje żądanie HTTPS', () => {
  const { app, writes } = signedNewsletter();
  const plan = preview(app);
  assert.equal(plan.method, 'one-click');
  const fetch = app.UrlFetchApp.fetch;
  app.UrlFetchApp.fetch = (url, options) => url.startsWith('https://dns.google/')
    ? { getResponseCode: () => 503 } : fetch(url, options);
  assert.equal(app.executeUnsubscribe(plan.job).status, 'error');
  assert.deepEqual(writes, []);
  app.UrlFetchApp.fetch = fetch;
  assert.equal(preview(app).method, 'one-click');
});
