const { readFileSync } = require('node:fs');
const { join } = require('node:path');
const { createHash, randomUUID } = require('node:crypto');
const vm = require('node:vm');

const source = new vm.Script(readFileSync(join(__dirname, '../PorzadekGmail.gs'), 'utf8'), {
  filename: 'PorzadekGmail.gs',
});

function message(id, { from = 'Anna <anna@example.org>', subject = 'Spotkanie',
  labels = ['INBOX'], date = Date.now(), headers = {} } = {}) {
  return {
    id, threadId: 'thread-' + id, internalDate: String(date), labelIds: labels, sizeEstimate: 512,
    payload: { headers: Object.entries({ From: from, Subject: subject, ...headers })
      .map(([name, value]) => ({ name, value })) },
  };
}

// A new Apps Script global scope, mailbox, lock and user storage for each scenario.
function mailbox(messages = []) {
  const mail = new Map(messages.map(item => [item.id, item]));
  const writes = [];
  const labels = [];
  const properties = new Map();
  const cache = new Map();
  const lock = {
    held: false,
    tryLock() {
      if (this.held) return false;
      this.held = true;
      return true;
    },
    releaseLock() { this.held = false; },
  };
  const users = {
    getProfile: () => ({ emailAddress: 'user@example.org', historyId: '100' }),
    History: { list: () => ({ historyId: '100' }) },
    Labels: {
      list: () => ({ labels }),
      create({ name }) {
        const label = { name, id: 'Label_1' };
        labels.push(label);
        return label;
      },
    },
    Messages: {
      // Return a superset, so tests exercise the server's own filtering.
      list: () => ({ messages: [...mail.values()] }),
      get(user, id) {
        if (!mail.has(id)) throw new Error('404 Not Found');
        return mail.get(id);
      },
      trash(user, id) {
        writes.push({ action: 'trash', user, id });
        mail.get(id).labelIds = ['TRASH'];
      },
      batchModify(body, user) {
        writes.push(structuredClone({ action: 'batchModify', user, ...body }));
        for (const id of body.ids) {
          const item = mail.get(id);
          item.labelIds = item.labelIds.filter(label => !body.removeLabelIds.includes(label))
            .concat(body.addLabelIds);
        }
      },
      send({ raw }, user) {
        writes.push({ action: 'send', user, message: Buffer.from(raw, 'base64url').toString() });
      },
    },
  };
  const app = {
    Gmail: { Users: users },
    LockService: { getUserLock: () => lock },
    PropertiesService: { getUserProperties: () => ({
      getProperty: key => properties.get(key) ?? null,
      setProperty: (key, value) => properties.set(key, value),
      deleteProperty: key => properties.delete(key),
    }) },
    CacheService: { getUserCache: () => ({
      put: (key, value) => cache.set(key, value),
      get: key => cache.get(key) ?? null,
      remove: key => cache.delete(key),
    }) },
    Utilities: {
      getUuid: randomUUID,
      DigestAlgorithm: { SHA_256: 'sha256' },
      Charset: { UTF_8: 'utf8' },
      computeDigest: (algo, data) => createHash(algo).update(Buffer.from(data)).digest(),
      base64Encode: data => Buffer.from(data).toString('base64'),
      base64EncodeWebSafe: data => Buffer.from(data).toString('base64url'),
      base64Decode: data => Buffer.from(data, 'base64'),
      base64DecodeWebSafe: data => Buffer.from(data, 'base64url'),
    },
    UrlFetchApp: { fetch() { throw new Error('Unexpected HTTP request'); } },
  };
  source.runInNewContext(app);
  return { app, users, mail, writes, labels, properties, lock, cache };
}

module.exports = { mailbox, message };
