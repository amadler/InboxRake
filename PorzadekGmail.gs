// W edytorze Apps Script dodaj usługę Gmail API v1 (Gmail).
// Wdróż jako aplikację internetową z dostępem tylko dla siebie.
function doGet() {
  return HtmlService.createHtmlOutput(page_(PropertiesService.getUserProperties().getProperty('mailboxAccount') || ''))
    .setTitle('InboxRake')
    .addMetaTag('viewport', 'width=device-width, initial-scale=1');
}

function triageLabel_() {
  const labels = Gmail.Users.Labels.list('me').labels || [];
  const label = labels.find(item => item.name.toLowerCase() === 'triage');
  return label ? label.id : '';
}

function readMessage_(id, triage) {
  let message;
  try {
    message = Gmail.Users.Messages.get('me', id, {
      format: 'metadata',
      metadataHeaders: ['From', 'Subject', 'List-Unsubscribe', 'Message-ID'],
      fields: 'id,threadId,internalDate,labelIds,sizeEstimate,payload(headers)'
    });
  } catch (error) {
    if (isNotFound_(error)) return null;
    throw error;
  }
  const labels = message.labelIds || [];
  if (labels.some(label => ['SENT','DRAFT','TRASH','SPAM'].includes(label))) return null;
  const headers = {};
  for (const header of message.payload.headers || []) headers[header.name.toLowerCase()] = header.value;
  return {
    id: message.id,
    threadId: message.threadId || '',
    messageId: (headers['message-id'] || '').trim().replace(/^<|>$/g, ''),
    ...normalizeSender_(headers.from || ''),
    subject: headers.subject || '(bez tematu)',
    date: Number(message.internalDate),
    bytes: message.sizeEstimate || 0,
    triage: labels.includes(triage),
    promotions: labels.includes('CATEGORY_PROMOTIONS'),
    newsletter: Boolean(headers['list-unsubscribe']),
    starred: labels.includes('STARRED')
  };
}

// Reserve a conservative upper bound for each batch across all dashboard tabs.
// Entries expire after a full rolling minute plus a small safety margin.
function reserve_(units) {
  const store = PropertiesService.getUserProperties();
  const now = Date.now();
  const entries = JSON.parse(store.getProperty('gmailBudget') || '[]')
    .filter(entry => entry.until > now);
  let cost = entries.reduce((sum, entry) => sum + entry.units, units);
  if (cost > 4600) {
    for (const entry of entries) {
      cost -= entry.units;
      if (cost <= 4600) return entry.until - now;
    }
  }
  entries.push({units, until:now + 65000});
  store.setProperty('gmailBudget', JSON.stringify(entries));
  return 0;
}

function withBudget_(units, action) {
  const lock = LockService.getUserLock();
  if (!lock.tryLock(1000)) return {wait:1500};
  try {
    const wait = reserve_(units);
    if (wait) return {wait};
    return action();
  } finally {
    lock.releaseLock();
  }
}

function readPage(start, end, cursor) {
  return withBudget_(510, () => readPage_(start, end, cursor));
}

function readTriagePage(start, end, cursor) {
  return withBudget_(510, () => readPage_(start, end, cursor, true));
}

function readPage_(start, end, cursor, triage = false) {
  if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start >= end) throw new Error('Błędny okres.');
  const query = '-in:sent -in:drafts -in:trash -in:spam after:' + (start / 1000 - 1) + ' before:' + end / 1000;
  return listMessages_(query + (triage ? ' label:Triage' : ' -label:Triage'), cursor,
    row => row.triage === triage && row.date >= start && row.date < end);
}

function messagePage_(options) {
  // Apps Script can return null for an empty partial response. Keep a field
  // even when there are no IDs or cursor, and let Gmail exceptions propagate.
  return Gmail.Users.Messages.list('me', {
    ...options, fields: options.fields + ',resultSizeEstimate'
  }) ?? {};
}

function listMessages_(query, cursor, matches) {
  const options = {
    q: query,
    maxResults: 25,
    fields: 'messages(id),nextPageToken'
  };
  if (cursor) options.pageToken = cursor;
  const result = messagePage_(options);
  const label = triageLabel_();
  const items = [];
  for (const message of result.messages || []) {
    const row = readMessage_(message.id, label);
    if (row && matches(row)) items.push(row);
  }
  return {
    items,
    next: result.nextPageToken || ''
  };
}

function listAttachmentIds(start, end, mb, triage, cursor) {
  if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start >= end || ![1, 5, 10].includes(mb)) {
    throw new Error('Niepoprawny zakres lub próg rozmiaru.');
  }
  const q = '-in:sent -in:drafts -in:trash -in:spam after:' + (start / 1000 - 1) + ' before:' + end / 1000 +
    (triage ? ' label:Triage' : ' -label:Triage') + ' has:attachment larger:' + mb + 'M';
  return withBudget_(5, () => {
    const options = {q, maxResults:500, fields:'messages(id),nextPageToken'};
    if (cursor) options.pageToken = cursor;
    const page = messagePage_(options);
    return {ids:(page.messages || []).map(message => message.id), next:page.nextPageToken || ''};
  });
}

function readSenderPage(sender, cursor) {
  if (typeof sender !== 'string' || !/^[a-z0-9.!#$%&'*+/=?^_`{|}~-]+@[a-z0-9.-]+\.[a-z]{2,}$/i.test(sender)) {
    throw new Error('Niepoprawny adres nadawcy.');
  }
  return withBudget_(510, () => listMessages_('-in:sent -in:drafts -in:trash -in:spam from:"' + sender + '"',
    cursor, row => row.email === sender));
}

function changeGroup(action, ids, sender, group) {
  if (!Array.isArray(ids)) throw new Error('Niepoprawna lista wiadomości.');
  const result = changeSelection(action, ids.map(id => ({id, sender, group})), '');
  if (result.failed) throw new Error(result.failed);
  return result.wait ? {wait:result.wait} : result.changed;
}

function changeSelection(action, entries, confirmation) {
  if (!['trash','triage'].includes(action) || !Array.isArray(entries) ||
      !entries.length || entries.length > 40 || entries.some(entry =>
        !entry || typeof entry.id !== 'string' || !/^[a-f0-9]+$/i.test(entry.id) ||
        typeof entry.sender !== 'string' || typeof entry.group !== 'string')) {
    throw new Error('Niepoprawna operacja.');
  }
  const requiredWord = action === 'trash' ? 'delete' : 'triage';
  if (entries.some(entry => entry.allowProtected === true) && confirmation !== requiredWord) {
    throw new Error('Wpisz ' + requiredWord + ', aby potwierdzić zmianę chronionych wiadomości.');
  }
  return withBudget_(entries.length * (action === 'trash' ? 40 : 20) + 60, () => {
    let label = triageLabel_();
    const eligible = [];
    const unavailable = [];
    const alreadyTriaged = [];
    for (const entry of new Map(entries.map(item => [item.id, item])).values()) {
      const row = readMessage_(entry.id, label);
      if (!row) {
        unavailable.push(entry.id);
        continue;
      }
      if (row.email !== entry.sender) continue;
      if (action === 'triage' && row.triage) {
        alreadyTriaged.push(entry.id);
        continue;
      }
      const [group, kind] = classify_(row);
      if (group !== entry.group || (kind === 'protected' && entry.allowProtected !== true)) continue;
      eligible.push(entry.id);
    }
    const skipped = entries.length - eligible.length;
    if (!eligible.length) return {changed:[], skipped, unavailable, alreadyTriaged};
    if (action === 'triage') {
      if (!label) label = Gmail.Users.Labels.create({name:'Triage', labelListVisibility:'labelShow', messageListVisibility:'show'}, 'me').id;
      Gmail.Users.Messages.batchModify({ids:eligible, addLabelIds:[label], removeLabelIds:['INBOX']}, 'me');
      return {changed:eligible, skipped, unavailable, alreadyTriaged};
    }
    const changed = [];
    for (const id of eligible) {
      try {
        Gmail.Users.Messages.trash('me', id);
        changed.push(id);
      } catch (error) {
        return {changed, skipped, unavailable, alreadyTriaged, failed:String(error.message || error)};
      }
    }
    return {changed, skipped, unavailable, alreadyTriaged};
  });
}

const protectedSubject = /\b(?:security|secure|password|verification|verify|sign[- ]?in|log[- ]?in|authentication|access|invitation|invite|account created|confirm your (?:account|email)|invoice|receipt|billing|payment|contract|agreement|terms|privacy (?:policy|notice)|renewal|welcome to|credentials|activation|subscription confirmed|order confirmation|two.factor|recovery|new login|passkey|api key|ssh key)\b|aktywac|kod dostępu|rejestrac|potwierdzenie|polityk|dokument|bezpiecz|weryfik|hasło|logowan|zalogo|dostęp|zaprosz|założen|faktur|płatnoś|opłacon|umow|regulamin|wyciąg|odnowien|potwierdź (?:swoje dane|konto|adres)/i;

function normalizeSender_(value) {
  const address = value.match(/<([^<>]+)>\s*$/)?.[1] || value;
  const email = /[A-Z0-9.!#$%&'*+/=?^_`{|}~-]+@[A-Z0-9.-]+\.[A-Z]{2,}/i.exec(address)?.[0]?.toLowerCase();
  const name = (email ? value.slice(0, value.toLowerCase().lastIndexOf(email)) : "").replace(/["<]/g, "").trim();
  return { email: email ?? "Nieznany adres", name: name || email || "Nieznany nadawca" };
}

function classify_(row) {
  if (row.starred || protectedSubject.test(row.subject)) return ["Chronione i oznaczone gwiazdką", "protected"];
  if (row.triage) return ["Triage", "triage"];
  if (/(?:^|@|\.)render\.com$|(?:^|@|\.)cloudflare\.com$/i.test(row.email) && /\b(?:build|deploy(?:ment)?)\s+failed\b|\bfailed\s+(?:build|deploy(?:ment)?)\b/i.test(row.subject)) {
    return ["Nieudane buildy lub wdrożenia", "candidate"];
  }
  if (row.email === "jobalerts-noreply@linkedin.com") return ["Alerty ofert pracy", "review"];
  if (/dependabot/i.test(row.subject)) return ["Alerty Dependabot", "review"];
  if (row.newsletter) return ["Wiadomości z listy mailingowej", "review"];
  if (row.promotions) return ["Promocje", "review"];
  return ["Pozostałe", "review"];
}


function mailboxInfo() {
  const profile = Gmail.Users.getProfile('me', {fields:'emailAddress,historyId'});
  const properties = PropertiesService.getUserProperties();
  if (properties.getProperty('mailboxAccount') !== profile.emailAddress) {
    properties.setProperty('mailboxAccount', profile.emailAddress);
  }
  return {account:profile.emailAddress, historyId:profile.historyId};
}

function isNotFound_(error) {
  return /\b404\b|requested entity was not found|not found|nie znaleziono/i.test(String(error.message || error));
}

function changeHistory(start, cursor) {
  return withBudget_(2, () => {
    const options = {startHistoryId:start, maxResults:100};
    if (cursor) options.pageToken = cursor;
    try {
      const page = Gmail.Users.History.list('me', options);
      const ids = new Set();
      for (const change of page.history || []) {
        for (const field of ['messagesAdded','messagesDeleted','labelsAdded','labelsRemoved']) {
          for (const item of change[field] || []) ids.add(item.message.id);
        }
      }
      return {ids:[...ids], next:page.nextPageToken || '', historyId:page.historyId};
    } catch (error) {
      if (isNotFound_(error)) return {expired:true};
      throw error;
    }
  });
}

function readChanged(ids) {
  if (!Array.isArray(ids) || ids.length < 1 || ids.length > 25 ||
      ids.some(id => typeof id !== 'string' || !/^[a-f0-9]+$/i.test(id))) throw new Error('Niepoprawna lista wiadomości.');
  return withBudget_(20 * ids.length + 1, () => {
    const label = triageLabel_();
    const items = ids.map(id => readMessage_(id, label));
    return {items:items.filter(Boolean), removed:ids.filter((_, index) => !items[index])};
  });
}






// RFC 6376 and RFC 8301. Only full-body RSA-SHA256 signatures with usable DNS keys.
function unfold_(value) {
  return value.replace(/\r\n(?=[ \t])/g, '');
}

function tags_(value) {
  const tags = Object.create(null);
  for (const part of unfold_(value).split(';')) {
    if (!part.trim()) continue;
    const match = /^[ \t]*([a-z][a-z0-9_]*)[ \t]*=[ \t]*(.*?)[ \t]*$/i.exec(part);
    if (!match || Object.prototype.hasOwnProperty.call(tags, match[1].toLowerCase())) return null;
    tags[match[1].toLowerCase()] = match[2];
  }
  return tags;
}

function decode64_(value, webSafe) {
  const data = String(value || '').replace(/[ \t\r\n]/g, '');
  if (!data || !(webSafe ? /^[\w-]+={0,2}$/ : /^[A-Za-z0-9+/]+={0,2}$/).test(data) || data.length % 4 === 1) {
    throw new Error('Nieprawidłowe kodowanie Base64.');
  }
  const padded = data.padEnd(Math.ceil(data.length / 4) * 4, '=');
  return webSafe ? Utilities.base64DecodeWebSafe(padded) : Utilities.base64Decode(padded);
}

function binary_(bytes) {
  let value = '';
  for (let i = 0; i < bytes.length; i += 8192) {
    value += String.fromCharCode(...bytes.slice(i, i + 8192).map(byte => byte & 255));
  }
  return value;
}

function sha256_(value) {
  const bytes = Array.from(value, character => character.charCodeAt(0) << 24 >> 24);
  return Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, bytes);
}

function hex_(bytes) {
  return Array.from(bytes, byte => (byte & 255).toString(16).padStart(2, '0')).join('');
}

function parseRaw_(raw) {
  const message = binary_(decode64_(raw, true));
  const split = message.indexOf('\r\n\r\n');
  if (split < 0 || split > 128000 || /(^|[^\r])\n|\r(?!\n)/.test(message)) return null;
  const headers = [];
  for (const line of message.slice(0, split).split(/\r\n(?![ \t])/)) {
    const colon = line.indexOf(':');
    if (colon < 1 || !/^[!-9;-~]+$/.test(line.slice(0, colon))) return null;
    headers.push({name:line.slice(0, colon).toLowerCase(), line});
  }
  return {headers, body:message.slice(split + 4)};
}

function canonicalHeader_(line, relaxed) {
  if (!relaxed) return line;
  const colon = line.indexOf(':');
  return line.slice(0, colon).toLowerCase() + ':' + unfold_(line.slice(colon + 1))
    .replace(/[ \t]+/g, ' ').replace(/^ | $/g, '');
}

function canonicalBody_(body, relaxed) {
  if (relaxed) body = body.replace(/[ \t]+(?=\r\n|$)/g, '').replace(/[ \t]+/g, ' ');
  body = body.replace(/(?:\r\n)+$/, '');
  return body ? body + '\r\n' : relaxed ? '' : '\r\n';
}

function isDomain_(host) {
  return typeof host === 'string' && host.length <= 253 &&
    /^(?:[a-z0-9](?:[a-z0-9-]{0,61}[a-z0-9])?\.)+[a-z](?:[a-z0-9-]{0,61}[a-z0-9])$/i.test(host);
}

function underDomain_(host, domain) {
  return host === domain || host.endsWith('.' + domain);
}

function lookupDns_(name, type) {
  const response = UrlFetchApp.fetch('https://dns.google/resolve?name=' + encodeURIComponent(name) + '&type=' + type,
    {followRedirects:false, muteHttpExceptions:true, validateHttpsCertificates:true});
  if (response.getResponseCode() !== 200) throw new Error('DNS jest niedostępny.');
  const answer = JSON.parse(response.getContentText());
  if (answer.Status !== 0 || answer.TC) throw new Error('DNS nie zwrócił pełnej odpowiedzi.');
  return (answer.Answer || []).filter(record => record.type === type).map(record => record.data);
}

function dkimKey_(domain, selector) {
  const records = lookupDns_(selector + '._domainkey.' + domain, 16);
  if (records.length !== 1) return null;
  const txt = records[0];
  if (!/^"[^"\\]*"(?:\s+"[^"\\]*")*$/.test(txt)) return null;
  const key = tags_(Array.from(txt.matchAll(/"([^"]*)"/g), match => match[1]).join(''));
  if (!key || (key.v && key.v !== 'DKIM1') || (key.k && key.k !== 'rsa') ||
      (key.h && !key.h.split(':').includes('sha256')) ||
      (key.s && !key.s.split(':').some(service => service === '*' || service === 'email')) ||
      (key.t || '').split(':').includes('y') || !key.p) return null;
  return key;
}

// A bounded DER reader for PKCS#1 and RSA SubjectPublicKeyInfo public keys.
function der_(bytes, start, tag) {
  if (bytes[start] !== tag || start + 2 > bytes.length) throw new Error('Nieprawidłowy klucz DKIM.');
  let size = bytes[start + 1], offset = start + 2;
  if (size & 128) {
    const width = size & 127;
    if (width < 1 || width > 2 || offset + width > bytes.length) throw new Error('Nieprawidłowy klucz DKIM.');
    size = 0;
    for (let i = 0; i < width; i++) size = size * 256 + bytes[offset++];
  }
  if (offset + size > bytes.length) throw new Error('Nieprawidłowy klucz DKIM.');
  return {value:bytes.slice(offset, offset + size), end:offset + size};
}

function rsaKey_(value) {
  let bytes = decode64_(value).map(byte => byte & 255);
  if (bytes.length > 1100) return null;
  let sequence = der_(bytes, 0, 0x30);
  if (sequence.end !== bytes.length) return null;
  if (sequence.value[0] === 0x30) {
    const algorithm = der_(sequence.value, 0, 0x30);
    if (!/^06092a864886f70d010101(0500)?$/.test(hex_(algorithm.value))) return null;
    const bits = der_(sequence.value, algorithm.end, 0x03);
    if (bits.end !== sequence.value.length || bits.value[0] !== 0) return null;
    bytes = bits.value.slice(1);
    sequence = der_(bytes, 0, 0x30);
    if (sequence.end !== bytes.length) return null;
  }
  const modulus = der_(sequence.value, 0, 0x02);
  const exponent = der_(sequence.value, modulus.end, 0x02);
  if (exponent.end !== sequence.value.length || !modulus.value.length || !exponent.value.length ||
      modulus.value[0] >= 128 || exponent.value[0] >= 128 || exponent.value.length > 4) return null;
  const n = BigInt('0x' + hex_(modulus.value));
  const e = BigInt('0x' + hex_(exponent.value));
  const bits = n.toString(2).length;
  if (bits < 1024 || bits > 8192 || !(n & BigInt(1)) || e < BigInt(3) || !(e & BigInt(1))) return null;
  return {n,e,width:Math.ceil(bits / 8)};
}

function rsaSha256Verify_(signature, key, data) {
  const bytes = decode64_(signature);
  if (!key || bytes.length !== key.width) return false;
  const signatureInt = BigInt('0x' + hex_(bytes));
  if (signatureInt >= key.n) return false;
  let residue = BigInt(1), factor = signatureInt;
  for (let bits = key.e; bits > 0; bits >>= BigInt(1)) {
    if (bits & BigInt(1)) residue = residue * factor % key.n;
    factor = factor * factor % key.n;
  }
  const digestInfo = '3031300d060960864801650304020105000420' + hex_(sha256_(data));
  const expected = '0001' + 'ff'.repeat(key.width - 3 - digestInfo.length / 2) + '00' + digestInfo;
  return residue.toString(16).padStart(key.width * 2, '0') === expected;
}

function verifiedDkim_(message, senderDomain, required, endpointHost) {
  if (!message || typeof BigInt !== 'function' || !isDomain_(senderDomain)) return null;
  for (const name of required) {
    if (message.headers.filter(header => header.name === name).length !== 1) return null;
  }
  const signatures = message.headers.filter(header => header.name === 'dkim-signature').slice(0, 5);
  for (const header of signatures) {
    try {
      const signature = tags_(header.line.slice(header.line.indexOf(':') + 1));
      if (!signature || signature.v !== '1' || signature.a !== 'rsa-sha256' || signature.l !== undefined ||
          (signature.q && !signature.q.split(':').includes('dns/txt')) || !signature.b || !signature.bh) continue;
      const domain = (signature.d || '').toLowerCase(), selector = (signature.s || '').toLowerCase();
      if (!isDomain_(domain) || !underDomain_(senderDomain, domain) || !underDomain_(endpointHost, domain) ||
          !/^[a-z0-9-]+(?:\.[a-z0-9-]+)*$/.test(selector) || selector.length > 100) continue;
      const idDomain = signature.i ? signature.i.slice(signature.i.lastIndexOf('@') + 1).toLowerCase() : domain;
      if (!underDomain_(idDomain, domain)) continue;
      const now = Math.floor(Date.now() / 1000);
      if ((signature.x && (!/^\d+$/.test(signature.x) || Number(signature.x) <= now)) ||
          (signature.t && (!/^\d+$/.test(signature.t) || Number(signature.t) > now + 300))) continue;
      const methods = (signature.c || 'simple/simple').split('/');
      const [headerMode, bodyMode = 'simple'] = methods;
      if (methods.length > 2 || !['simple','relaxed'].includes(headerMode) || !['simple','relaxed'].includes(bodyMode)) continue;
      const signed = (signature.h || '').toLowerCase().split(':').map(name => name.trim());
      if (!required.every(name => signed.includes(name))) continue;
      const body = canonicalBody_(message.body, bodyMode === 'relaxed');
      if (Utilities.base64Encode(sha256_(body)) !== signature.bh.replace(/[ \t]/g, '')) continue;
      const remaining = message.headers.filter(item => item !== header).reverse();
      const lines = [];
      for (const name of signed) {
        const index = remaining.findIndex(item => item.name === name);
        if (index !== -1) lines.push(canonicalHeader_(remaining.splice(index, 1)[0].line, headerMode === 'relaxed'));
      }
      const blank = header.line.replace(/([:;][ \t\r\n]*b[ \t\r\n]*=)[^;]*/i, '$1');
      if (blank === header.line) continue;
      const data = lines.join('\r\n') + '\r\n' + canonicalHeader_(blank, headerMode === 'relaxed');
      const key = dkimKey_(domain, selector);
      if (key && (!(key.t || '').split(':').includes('s') || idDomain === domain) &&
          rsaSha256Verify_(signature.b, rsaKey_(key.p), data)) return {domain,signed};
    } catch (_) {
      // Unsupported, malformed or unverifiable signatures use the fallback.
    }
  }
  return null;
}

function headerValues_(headers, name) {
  return headers.filter(header => header.name.toLowerCase() === name)
    .map(header => unfold_(header.value).trim());
}

function parseMailto_(link) {
  try {
    const addressAndQuery = /^mailto:([^?]+)(?:\?(.*))?$/i.exec(link);
    if (!addressAndQuery) return null;
    const to = decodeURIComponent(addressAndQuery[1]);
    if (!mailboxAddress_(to)) return null;
    const values = Object.create(null);
    for (const pair of (addressAndQuery[2] || '').split('&').filter(Boolean)) {
      const equal = pair.indexOf('=');
      if (equal < 1) return null;
      const key = decodeURIComponent(pair.slice(0, equal)).toLowerCase();
      if (!['subject','body'].includes(key) || Object.prototype.hasOwnProperty.call(values, key)) return null;
      values[key] = decodeURIComponent(pair.slice(equal + 1));
    }
    const subject = values.subject || 'unsubscribe';
    const body = (values.body || '').replace(/\r\n/g, '\n');
    const unsubscribeText = /^(?:(?:please[ ]+)?(?:unsubscribe|remove me)(?:[ :]+[A-Za-z0-9_+=/.@-]{1,160})?|[A-Za-z0-9_+=/.@-]{8,160})$/i;
    if (!unsubscribeText.test(subject) || (body && !unsubscribeText.test(body.trim()))) return null;
    return {to,subject,body};
  } catch (_) {
    return null;
  }
}

function mailboxAddress_(address) {
  return typeof address === 'string' && address.length <= 254 &&
    /^[a-z0-9!#$%&'*+/=?^_`{|}~-]+(?:\.[a-z0-9!#$%&'*+/=?^_`{|}~-]+)*@[a-z0-9.-]+$/i.test(address) &&
    isDomain_(address.split('@')[1]);
}

function httpsDestination_(url) {
  const target = /^https:\/\/([a-z0-9.-]+)(?:[/?][\x21-\x7e]*)?$/i.exec(url);
  if (!target || url.length > 2048 || /[\\#<>"]|%(?:0[0-9a-f]|1[0-9a-f]|7f)/i.test(url)) return null;
  const host = target[1].toLowerCase();
  return isDomain_(host) ? {host,url} : null;
}

function unsubscribeHeaders_(headers) {
  const unsubscribe = headerValues_(headers, 'list-unsubscribe');
  const post = headerValues_(headers, 'list-unsubscribe-post');
  const list = headerValues_(headers, 'list-id');
  const from = headerValues_(headers, 'from');
  if (from.length !== 1) return null;
  const sender = normalizeSender_(from[0]);
  if (!mailboxAddress_(sender.email)) return null;
  const listId = list.length === 1 ? /^(.*?)<([a-z0-9][a-z0-9._+-]*)>$/i.exec(list[0]) : null;
  const listLabel = listId ? listId[1].trim().replace(/^"|"$/g, '') || listId[2] : sender.name;
  const destinations = unsubscribe.length === 1
    ? Array.from(unsubscribe[0].matchAll(/<([^<>\s]+)>/g), match => match[1]) : [];
  const https = destinations.map(httpsDestination_).filter(Boolean);
  const mail = destinations.map(parseMailto_).filter(Boolean);
  const endpoint = post.length === 1 && post[0] === 'List-Unsubscribe=One-Click' && https.length === 1 ? https[0] : null;
  const mailto = mail.length === 1 ? mail[0] : null;
  const id = listId?.[2].toLowerCase() || '';
  // Without List-ID, only identical unsubscribe instructions can be identified as one subscription.
  const key = id ? 'list:' + sender.email.split('@')[1] + ':' + id : JSON.stringify([sender.email,endpoint?.url,mailto]);
  return {sender:sender.email, name:listLabel.slice(0,180), listId:id, key, endpoint, mailto};
}

function shortKey_(text) {
  return Utilities.base64EncodeWebSafe(Utilities.computeDigest(Utilities.DigestAlgorithm.SHA_256, text));
}

function unsubscribeReceiptKey_(candidate) {
  // Without List-ID, avoid retrying rotating or personalized URLs from the same sender.
  return 'unsubscribe:receipt:' + shortKey_(candidate.listId ? candidate.key : 'sender:' + candidate.sender);
}

function unsubscribeReceipt_(properties, key) {
  const value = properties.getProperty(key);
  if (!value) return null;
  const [status, time] = value.split(':');
  return {status:status === 'accepted' || status === 'sent' ? status : 'unchecked', time:Number(time)};
}

function previousUnsubscribe_(receipt) {
  return {
    method:'previous',
    status:receipt.status,
    attemptedAt:receipt.time,
    detail:receipt.status === 'unchecked'
      ? 'Zapisano próbę. Jeśli nie ma wyniku, sprawdź listę w Gmailu.'
      : 'Zapisano wcześniejszą wysyłkę dla tej listy.'
  };
}

function unsubscribeCandidates(ids) {
  if (!Array.isArray(ids) || !ids.length || ids.length > 25 ||
      ids.some(id => typeof id !== 'string' || !/^[a-f0-9]+$/i.test(id))) throw new Error('Niepoprawne zaznaczenie.');
  return withBudget_(20 * ids.length, () => {
    const candidates = [];
    for (const id of new Set(ids)) {
      try {
        const message = Gmail.Users.Messages.get('me', id, {
          format:'metadata',
          metadataHeaders:['From','List-Id','List-Unsubscribe','List-Unsubscribe-Post'],
          fields:'id,sizeEstimate,labelIds,payload(headers)'
        });
        if ((message.labelIds || []).some(label => ['SPAM','TRASH','DRAFT','SENT'].includes(label))) continue;
        const headers = unsubscribeHeaders_(message.payload?.headers || []);
        if (!headers) continue;
        const key = shortKey_(headers.key);
        const receipt = unsubscribeReceipt_(PropertiesService.getUserProperties(), unsubscribeReceiptKey_(headers));
        if (receipt) {
          candidates.push({id,key,sender:headers.sender,listId:headers.listId,name:headers.name,
            preference:3, previous:previousUnsubscribe_(receipt)});
          continue;
        }
        const cache = CacheService.getUserCache();
        const token = Utilities.getUuid();
        const canVerify = headers.endpoint && message.sizeEstimate > 0 && message.sizeEstimate <= 1048576;
        cache.put('unsubscribe:source:' + token, JSON.stringify({id, ...headers, canVerify:Boolean(canVerify)}), 1800);
        candidates.push({id,key,token,sender:headers.sender,listId:headers.listId,name:headers.name,
          preference:canVerify ? 2 : headers.mailto ? 1 : 0});
      } catch (error) {
        if (!isNotFound_(error)) {
          if (/quota|rate limit|429|per minute/i.test(String(error.message || error))) throw error;
          candidates.push({id,error:'Nie udało się odczytać nagłówków.'});
        }
      }
    }
    return {candidates};
  });
}

function publicAddress_(value, type) {
  if (type === 28) return /^[23][a-f0-9]{3}:[a-f0-9:]+$/i.test(value) &&
    !/^(?:2001:0(?:0?[0-9a-f])?:|2001:db8:|2002:|3fff:)/i.test(value);
  const match = /^(\d{1,3})\.(\d{1,3})\.(\d{1,3})\.(\d{1,3})$/.exec(value);
  if (!match) return false;
  const [a,b,c,d] = match.slice(1).map(Number);
  if ([a,b,c,d].some(octet => octet > 255)) return false;
  return !([0,10,127].includes(a) || a >= 224 || (a === 100 && b >= 64 && b <= 127) ||
    (a === 169 && b === 254) || (a === 172 && b >= 16 && b <= 31) || (a === 192 && b === 168) ||
    (a === 192 && [0,88].includes(b)) || (a === 198 && [18,19].includes(b)));
}

function requirePublicHost_(host) {
  const ipv4 = lookupDns_(host, 1), ipv6 = lookupDns_(host, 28);
  if ((!ipv4.length && !ipv6.length) || ipv4.some(ip => !publicAddress_(ip, 1)) ||
      ipv6.some(ip => !publicAddress_(ip, 28))) throw new Error('Adres wypisania nie jest publicznym adresem HTTPS.');
}

function eligibleOneClick_(candidate) {
  if (!candidate.canVerify) return false;
  const response = Gmail.Users.Messages.get('me', candidate.id, {format:'raw',fields:'raw,labelIds'});
  if (!response.raw || response.raw.length > 1400000 ||
      (response.labelIds || []).some(label => ['SPAM','TRASH','DRAFT','SENT'].includes(label))) return false;
  const message = parseRaw_(response.raw);
  if (!message) return false;
  const parsed = unsubscribeHeaders_(message.headers.map(header => ({
    name:header.name, value:header.line.slice(header.line.indexOf(':') + 1)
  })));
  if (!parsed || parsed.sender !== candidate.sender || parsed.listId !== candidate.listId ||
      parsed.endpoint?.url !== candidate.endpoint.url) return false;
  const required = ['from','list-unsubscribe','list-unsubscribe-post'];
  if (parsed.listId) required.push('list-id');
  if (!verifiedDkim_(message, parsed.sender.split('@')[1], required, parsed.endpoint.host)) return false;
  requirePublicHost_(parsed.endpoint.host);
  return true;
}

function validJobToken_(token) {
  return typeof token === 'string' && /^[a-f0-9-]{36}$/i.test(token);
}

function prepareUnsubscribe(token) {
  if (!validJobToken_(token)) throw new Error('Niepoprawna lista.');
  const cache = CacheService.getUserCache();
  const source = cache.get('unsubscribe:source:' + token);
  if (!source) throw new Error('Podgląd listy wygasł.');
  const candidate = JSON.parse(source);
  return withBudget_(candidate.canVerify ? 60 : 1, () => {
    const receiptKey = unsubscribeReceiptKey_(candidate);
    const receipt = unsubscribeReceipt_(PropertiesService.getUserProperties(), receiptKey);
    if (receipt) return previousUnsubscribe_(receipt);
    let verified = false;
    try {
      verified = eligibleOneClick_(candidate);
    } catch (error) {
      if (/quota|rate limit|429|per minute/i.test(String(error.message || error))) throw error;
      // If raw mail, DNS or DKIM is unavailable, fall back to the displayed mailto or manual action.
    }
    const method = verified ? 'one-click' : candidate.mailto ? 'mailto' : 'manual';
    if (method === 'manual') return {method};
    const job = Utilities.getUuid();
    const target = method === 'one-click' ? candidate.endpoint : candidate.mailto;
    cache.put('unsubscribe:job:' + job, JSON.stringify({method,target,receiptKey}), 1800);
    return {method,job,destination:target.host || target.to,
      subject:target.subject || '',body:target.body || ''};
  });
}

function mimeWord_(subject) {
  if (/^[\x20-\x7e]+$/.test(subject)) return subject;
  const chunks = [];
  let part = '';
  for (const character of subject) {
    const next = part + character;
    if (Utilities.newBlob(next).getBytes().length > 42) {
      chunks.push(part);
      part = character;
    } else part = next;
  }
  if (part) chunks.push(part);
  return chunks.map(chunk => '=?UTF-8?B?' + Utilities.base64Encode(chunk, Utilities.Charset.UTF_8) + '?=').join('\r\n ');
}

function sendUnsubscribeMail_(target) {
  const from = Gmail.Users.getProfile('me', {fields:'emailAddress'}).emailAddress;
  if (!mailboxAddress_(from)) throw new Error('Nie można potwierdzić adresu konta Gmail.');
  const body = Utilities.base64Encode(target.body, Utilities.Charset.UTF_8).match(/.{1,76}/g)?.join('\r\n') || '';
  const message = ['From: ' + from, 'To: ' + target.to, 'Subject: ' + mimeWord_(target.subject),
    'MIME-Version: 1.0', 'Content-Type: text/plain; charset=UTF-8', 'Content-Transfer-Encoding: base64', '', body, ''].join('\r\n');
  Gmail.Users.Messages.send({raw:Utilities.base64EncodeWebSafe(message, Utilities.Charset.UTF_8)}, 'me');
}

function executeUnsubscribe(token) {
  if (!validJobToken_(token)) return {status:'error', detail:'Niepoprawna operacja.'};
  const cache = CacheService.getUserCache();
  const key = 'unsubscribe:job:' + token;
  // Consume the server-owned plan before issuing any outbound request.
  const job = withBudget_(101, () => {
    const source = cache.get(key);
    if (!source) return null;
    const prepared = JSON.parse(source);
    if (!/^unsubscribe:receipt:[A-Za-z0-9_=-]+$/.test(prepared.receiptKey || '')) {
      cache.remove(key);
      return null;
    }
    const properties = PropertiesService.getUserProperties();
    const receipt = unsubscribeReceipt_(properties, prepared.receiptKey);
    cache.remove(key);
    if (receipt) return {previous:previousUnsubscribe_(receipt)};
    const time = Date.now();
    // Persist the attempt while holding the lock, before any outbound action.
    properties.setProperty(prepared.receiptKey, 'pending:' + time);
    return {...prepared, time};
  });
  if (job?.wait) return job;
  if (job?.previous) return {...job.previous, duplicate:true};
  if (!job) return {status:'error', detail:'Żądanie już użyte lub podgląd wygasł.'};
  const properties = PropertiesService.getUserProperties();
  if (job.method === 'one-click') {
    try {
      requirePublicHost_(job.target.host);
    } catch (_) {
      // DNS failed before the request was sent, so a fresh confirmation may safely retry.
      properties.deleteProperty(job.receiptKey);
      return {status:'error', detail:'Żądanie nie zostało wysłane. Nie udało się sprawdzić adresu HTTPS.'};
    }
  }
  try {
    if (job.method === 'one-click') {
      const response = UrlFetchApp.fetch(job.target.url, {
        method:'post',
        contentType:'application/x-www-form-urlencoded',
        payload:'List-Unsubscribe=One-Click',
        validateHttpsCertificates:true,
        followRedirects:false,
        muteHttpExceptions:true
      });
      const code = response.getResponseCode();
      if (code < 200 || code >= 300) {
        return {status:'error', detail:'Serwer listy zwrócił HTTP ' + code + '. Ponowna wysyłka została zablokowana.'};
      }
      properties.setProperty(job.receiptKey, 'accepted:' + job.time);
      return {status:'accepted', attemptedAt:job.time};
    }
    sendUnsubscribeMail_(job.target);
    properties.setProperty(job.receiptKey, 'sent:' + job.time);
    return {status:'sent', attemptedAt:job.time};
  } catch (_) {
    return {status:'error', detail:'Brak potwierdzenia wykonania. Ponowna wysyłka została zablokowana. Sprawdź Gmail.'};
  }
}

// Discovery only reads selected headers. The unsubscribe preview verifies selected lists later.
function scanSubscriptionPage(start, end, segment, cursor) {
  if (!Number.isSafeInteger(start) || !Number.isSafeInteger(end) || start >= end ||
      !['current','promotions','other'].includes(segment)) throw new Error('Niepoprawny zakres wyszukiwania subskrypcji.');
  return withBudget_(505, () => {
    const category = segment === 'promotions' ? ' category:promotions' : segment === 'other' ? ' -category:promotions' : '';
    const q = '-in:sent -in:drafts -in:trash -in:spam after:' + (start / 1000 - 1) +
      ' before:' + end / 1000 + category;
    const options = {q, maxResults:25, fields:'messages(id,threadId),nextPageToken'};
    if (cursor) options.pageToken = cursor;
    const page = messagePage_(options);
    const references = page.messages || [];
    const properties = PropertiesService.getUserProperties();
    const items = [];
    for (const reference of references) {
      let message;
      try {
        message = Gmail.Users.Messages.get('me', reference.id, {
          format:'metadata',
          metadataHeaders:['From','List-Id','List-Unsubscribe','List-Unsubscribe-Post'],
          fields:'internalDate,labelIds,payload(headers)'
        });
      } catch (error) {
        if (isNotFound_(error)) continue;
        throw error;
      }
      const date = Number(message.internalDate);
      if (date < start || date >= end || !Number.isFinite(date) ||
          (message.labelIds || []).some(label => ['SPAM','TRASH','DRAFT','SENT'].includes(label))) continue;
      const headers = message.payload?.headers || [];
      if (!headerValues_(headers, 'list-id').length && !headerValues_(headers, 'list-unsubscribe').length) continue;
      const subscription = unsubscribeHeaders_(headers);
      if (!subscription) continue;
      const receipt = unsubscribeReceipt_(properties, unsubscribeReceiptKey_(subscription));
      items.push({
        id:reference.id, threadId:reference.threadId || '', date, key:shortKey_(subscription.key),
        sender:subscription.sender, name:subscription.name, listId:subscription.listId,
        preference:subscription.endpoint ? 2 : subscription.mailto ? 1 : 0,
        previous:receipt ? previousUnsubscribe_(receipt) : null
      });
    }
    return {items, scanned:references.length, next:page.nextPageToken || ''};
  });
}


function page_(account) {
  const mailbox = JSON.stringify(account || "").replace(/</g, "\\u003c");
  return `<!doctype html>
<html lang="pl">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<meta name="referrer" content="no-referrer">
<title>InboxRake</title>
<style>:root{color-scheme:light;--ink:#162938;--muted:#516475;--line:#dce4ea;--page:#f4f7fa;--accent:#00645a;--accent-dark:#00463f;--white:#fff;--red:#9e3037;font:16px/1.45 Inter,system-ui,sans-serif}
*{box-sizing:border-box} [hidden]{display:none!important}
body{margin:0;background:var(--page);color:var(--ink)} 
header{height:70px;background:#781F38;color:white;display:flex;align-items:center;justify-content:space-between;padding:0 max(24px,calc((100vw - 1110px)/2));gap:12px}
.brand{display:flex;align-items:center;gap:12px;font-weight:720;white-space:nowrap}.brand-mark{display:grid;place-items:center;width:37px;height:37px;background:#194b50;color:#a4ece1;border-radius:10px;font-size:23px}
main{max-width:1160px;margin:auto;padding:42px 24px}.heading,.dialog-title{display:flex;justify-content:space-between;align-items:center;gap:18px}.heading{margin-bottom:25px}h1,h2,h3,p{margin:0}h1{font-size:clamp(30px,5vw,46px);letter-spacing:-.04em;line-height:1.1}h2{font-size:21px}h3{font-size:16px}p{color:var(--muted);margin-top:8px}
button,.button,select,input{font:inherit}button,.button{display:inline-flex;justify-content:center;align-items:center;gap:7px;min-height:41px;border:1px solid transparent;border-radius:8px;padding:8px 13px;background:var(--accent);color:white;text-decoration:none;font-weight:650;font-size:14px;cursor:pointer;white-space:nowrap}button:hover,.button:hover{background:var(--accent-dark)}button:disabled{opacity:.55;cursor:wait}.secondary{background:white;color:var(--ink);border-color:var(--line)}.secondary:hover{background:#eef3f7;color:var(--ink)}.danger{background:var(--red)}.danger:hover{background:#7a2129}.icon{min-width:40px;font-size:21px;padding:3px}.actions{display:flex;flex-wrap:wrap;gap:8px;align-items:center}a{color:var(--accent)}:focus-visible{outline:3px solid #387db5;outline-offset:3px}
.stats{display:grid;grid-template-columns:repeat(4,minmax(0,1fr));gap:14px;margin-bottom:24px}.stats>div,.panel{background:white;border:1px solid var(--line);border-radius:12px}.stats>div{padding:16px 18px}.stats span{display:block;font-size:14px;color:var(--muted)}.stats strong{display:block;margin-top:5px;font-size:28px;letter-spacing:-.035em}
.panel{overflow:hidden}.empty{padding:34px 25px}.toolbar{padding:15px 17px;display:grid;grid-template-columns:minmax(180px,1fr) auto auto;gap:10px;background:#fcfdfe;border-bottom:1px solid var(--line)}input,select{min-width:0;max-width:100%;border:1px solid #cbd8e0;border-radius:8px;background:white;padding:9px 10px;color:var(--ink);font-size:14px}input::placeholder{color:var(--muted)}
.sender{border-bottom:1px solid var(--line)}.sender:last-child{border-bottom:0}summary{cursor:pointer}.sender>summary{display:flex;gap:14px;align-items:center;padding:13px 17px;min-height:64px}.sender>summary::-webkit-details-marker{display:none}.sender>summary::before{content:"›";font-size:22px;color:var(--accent)}.sender[open]>summary::before{transform:rotate(90deg)}.sender[open]>summary{background:#f3f8f9}.sender-name{flex:1;min-width:0;overflow-wrap:anywhere}.sender-name strong,.sender-name small{display:block}.sender-name small,.meta,.message small{font-size:14px;color:var(--muted)}.sender-count{text-align:right;white-space:nowrap}.types{padding:0 17px 10px 35px}.type{padding:12px 0;border-top:1px solid var(--line)}.type-row{display:flex;justify-content:space-between;align-items:center;gap:10px;flex-wrap:wrap}.type-head{display:flex;align-items:center;gap:8px;flex-wrap:wrap}.badge{font-size:13px;border-radius:5px;padding:2px 7px;background:#edf1f5;color:#354857;white-space:nowrap}.badge.protected{background:#ddf6ed;color:#075145}.badge.candidate{background:#fae6e8;color:#862c32}.badge.triage{background:#e5edfe;color:#203f75}.messages{margin-top:8px}.messages>summary{color:var(--accent);font-size:14px;font-weight:650}.message{display:flex;gap:12px;align-items:baseline;margin:0;padding:7px 0;border-bottom:1px solid var(--line);overflow-wrap:anywhere}.message a{flex:1}.message small{white-space:nowrap}.message input{width:16px;height:16px;flex-shrink:0}.no-results{padding:18px}.visually-hidden{position:absolute;width:1px;height:1px;padding:0;margin:-1px;overflow:hidden;clip-path:inset(50%);white-space:nowrap}
#status,#setup-error{padding:10px 12px;margin:0 0 14px;background:#eaf4ff;border:1px solid #b6cee2;border-radius:8px;white-space:pre-line}#status.error,#setup-error{background:#fff0f0;border-color:#ecbbbd;color:#862c32}
dialog{max-height:calc(100dvh - 30px);width:min(530px,calc(100vw - 26px));border:1px solid var(--line);border-radius:14px;padding:23px;color:var(--ink);box-shadow:0 16px 54px #0f25384d}dialog::backdrop{background:#10273682}dialog label{display:block;margin:14px 0;font-weight:650}dialog code,dialog input{display:block;width:100%;margin-top:4px;overflow-wrap:anywhere}dialog code{background:var(--page);padding:8px;border-radius:6px;font-size:13px}dialog ul{max-height:220px;overflow:auto;padding-left:23px}dialog form>button{margin:12px 0}
@media(max-width:700px){main{padding:26px 14px}header{padding:0 14px}.heading{align-items:flex-start;flex-direction:column}.stats{grid-template-columns:repeat(2,minmax(0,1fr));gap:8px}.stats>div{padding:12px}.toolbar{grid-template-columns:1fr 1fr}.toolbar input{grid-column:1/-1}.types{padding-left:19px}.sender>summary{padding:11px 13px}.message small{white-space:normal;min-width:62px}}
#period-form{display:grid;justify-items:end;gap:9px}
#period-form label{font-size:14px;font-weight:650}
.custom-dates input{width:140px}
@media(max-width:700px){#period-form{justify-items:start}}

.sync-bar{height:58px;margin-bottom:14px;display:grid;grid-template-columns:minmax(0,1fr) auto;align-items:center;gap:8px}
.sync-bar #status{grid-column:1;grid-row:1;margin:0;max-height:58px;overflow:auto}
.sync-controls{grid-column:2;grid-row:1;min-width:110px;text-align:right}
#source{white-space:nowrap;overflow:hidden;text-overflow:ellipsis}
.heading>div:first-child{min-width:0;max-width:100%}
.view-options{margin-bottom:12px}.view-options label{display:inline-flex;align-items:center;gap:8px;cursor:pointer}.view-options input{width:17px;height:17px;margin:0;accent-color:var(--accent)}
.sender[open]>summary{background:#e8f4f2;box-shadow:inset 4px 0 var(--accent)}
.sender>.types{margin:8px 17px 14px 54px;padding:0 14px 10px;background:#f4f9f8;border-left:3px solid #9ccbc4;border-radius:0 8px 8px 0}
.sender>.types>.type:first-child{border-top:0}
.messages[open]>.message{margin-left:18px;padding-left:10px;border-left:2px solid #b5d5d0;background:#fff}
@media(max-width:700px){.sender>.types{margin-left:28px;margin-right:10px;padding-inline:9px}}

body{padding-bottom:150px}
.bulk-bar{position:fixed;z-index:5;bottom:max(10px,env(safe-area-inset-bottom));inset-inline:12px;margin:auto;width:min(760px,calc(100% - 24px));padding:10px 12px;background:#122737;color:#fff;border-radius:12px;box-shadow:0 8px 30px #10273655;display:grid;gap:8px}
.bulk-bar .actions{justify-content:flex-start}.bulk-bar strong{margin-right:auto}
.bulk-bar .operation{display:flex;gap:8px;align-items:center;flex-wrap:wrap}.operation-error{color:#ffd3d6}.operation-label{overflow-wrap:anywhere;white-space:normal}
.spinner{display:inline-block;width:17px;height:17px;border:2px solid #cde2e5;border-right-color:transparent;border-radius:50%;animation:spin .8s linear infinite;flex:none}
@keyframes spin{to{transform:rotate(360deg)}}@media(prefers-reduced-motion:reduce){.spinner{animation:none}}
.group-select{display:inline-flex;gap:5px;align-items:center;color:var(--muted);font-size:14px}.group-select input{accent-color:var(--accent)}
.sender-history{margin:8px 0;display:flex;align-items:center;gap:8px;flex-wrap:wrap}
#confirm-effect{margin-bottom:12px}#confirm-list{display:grid;gap:4px;max-height:36dvh;overflow:auto;margin-bottom:12px}
.confirm-sender{border:1px solid var(--line);border-radius:6px;padding:7px;overflow-wrap:anywhere}.confirm-sender ul{margin:6px 0;max-height:none;overflow:visible}.protected-item{color:#922e37}
#protected-warning{margin:10px 0;background:#fff0f0;border:1px solid #ecbbbd;border-radius:6px;padding:9px 10px;color:#862c32}
#protected-warning label{margin:6px 0 0}.bulk-confirm-actions{justify-content:flex-end}

#protected-warning code{display:inline;width:auto;margin:0;padding:1px 5px}
.toolbar{grid-template-columns:minmax(180px,1fr) repeat(3,auto)}
@media(max-width:900px){.toolbar{grid-template-columns:repeat(3,minmax(0,1fr))}.toolbar input{grid-column:1/-1}}
@media(max-width:550px){.toolbar{grid-template-columns:minmax(0,1fr) minmax(0,1fr)}#attachment-size{grid-column:1/-1}}

#unsubscribe-dialog{width:min(680px,calc(100vw - 26px))}
#unsubscribe-list{max-height:48dvh;overflow:auto;margin:10px 0}
.unsubscribe-row{display:flex;justify-content:space-between;gap:12px;padding:10px 0;border-bottom:1px solid var(--line)}
.unsubscribe-row small,.unsubscribe-row a{display:block;overflow-wrap:anywhere}
.unsubscribe-row details{margin-top:5px}.unsubscribe-mail-body{white-space:pre-wrap;overflow-wrap:anywhere}
#unsubscribe-progress{min-height:1.45em}
@media(max-width:500px){.unsubscribe-row{display:block}}

.dashboard-nav{display:flex;gap:7px;margin-bottom:14px}
.dashboard-nav [aria-pressed="true"]{border-color:var(--accent);background:#eaf5f3;color:var(--accent-dark)}
.subscriptions{padding:20px;overflow:visible}.catalog-tools{margin-top:14px}
#catalog-progress{min-height:1.45em}#catalog-history-range{font-size:14px}
.catalog-item{border-top:1px solid var(--line);padding:12px 0;display:flex;align-items:center;justify-content:space-between;gap:12px;overflow-wrap:anywhere}
.catalog-item small{display:block;color:var(--muted);margin:4px 0 0 23px}
.catalog-name{display:flex;gap:8px;align-items:center}.catalog-name input{accent-color:var(--accent)}
.catalog-actions{position:sticky;bottom:8px;background:#122737;color:#fff;box-shadow:0 4px 15px #10273633;border-radius:9px;padding:9px 12px}
.catalog-actions strong{margin-right:auto}
@media(max-width:540px){.catalog-item{align-items:flex-start;flex-direction:column}.subscriptions{padding:14px}}
.sender-actions{display:flex;gap:6px;flex-wrap:wrap}
.sender-actions button{min-height:34px;padding:6px 10px;font-size:13px}
.sender-actions button{gap:4px}
.sender-actions .remove-all{color:var(--red);border-color:#e4bec4}
.sender-actions .remove-all:hover{background:#fff0f0}
#queue-count{color:#bbf3ea}
#confirm-title{overflow-wrap:anywhere;min-width:0}
#sender-unsubscribe{margin:12px 0;overflow-wrap:anywhere}
#sender-unsubscribe label{display:flex;align-items:center;gap:8px;margin:6px 0}
#sender-unsubscribe input{width:17px;height:17px;margin:0;accent-color:var(--accent)}
#sender-plans{max-height:18dvh;overflow:auto;font-size:14px}
#sender-plans p{margin:4px 0;white-space:pre-wrap}
@media(max-width:700px){.sender>summary{flex-wrap:wrap;gap:8px}.sender-actions{width:100%;flex-wrap:nowrap}.sender-actions button{flex:1;padding:6px;min-height:40px;white-space:normal}.history-suffix{display:none}}
</style>

</head>
<body>
<header><div class="brand"><span class="brand-mark" aria-hidden="true">✉</span>InboxRake</div><button id="clear-cache" class="secondary">Wyczyść lokalne dane</button></header>
<main>
  <section class="heading">
    <div><h1>Przegląd poczty</h1><p id="source"></p></div>
    <form id="period-form">
      <div class="actions">
        <label for="period">Okres</label>
        <select id="period">
          <option value="today">Dziś</option>
          <option value="week">Tydzień</option>
          <option value="month" selected>Miesiąc</option>
          <option value="year">Rok</option>
          <option value="custom">Własny zakres</option>
        </select>
        <button id="refresh" type="button">Odśwież</button>
      </div>
      <div class="actions custom-dates" id="custom-dates" hidden>
        <label for="date-from">Od</label><input type="date" id="date-from" required disabled>
        <label for="date-to">Do</label><input type="date" id="date-to" required disabled>
        <button type="submit" id="apply-period">Pokaż</button>
      </div>
    </form>
  </section>
  <nav class="dashboard-nav" aria-label="Widok dashboardu">
    <button id="view-mail" type="button" class="secondary" aria-pressed="true">Poczta</button>
    <button id="view-subscriptions" type="button" class="secondary" aria-pressed="false">Subskrypcje</button>
  </nav>
  <div id="mail-options" class="view-options">
    <label><input id="single-thread" type="checkbox"> Jeden otwarty wątek</label>
  </div>
  <div class="sync-bar">
    <p id="status" role="status" hidden></p>
    <div class="sync-controls">
      <button id="stop" class="secondary" hidden>Zatrzymaj</button>
      <button id="show-changes" type="button" hidden>Pokaż zmiany</button>
    </div>
  </div>
  <div id="mail-view">
  <section id="summary" class="stats" aria-label="Podsumowanie" hidden>
    <div><span>Wiadomości w widoku</span><strong id="total"></strong></div>
    <div><span>Nadawcy</span><strong id="senders"></strong></div>
    <div><span>Kandydaci do kosza</span><strong id="candidates"></strong></div>
    <div><span id="size-label">Szacunkowy rozmiar poczty</span><strong id="size"></strong></div>
  </section>
  <section id="empty" class="panel empty">
    <h2>Wiadomości z Gmaila</h2><p id="empty-copy">Po pobraniu danych rozwiń nadawcę, aby przejrzeć grupy.</p>
  </section>
  <section id="inbox" class="panel" hidden>
    <div class="toolbar">
      <input type="search" id="filter" placeholder="Szukaj nadawcy lub tematu" aria-label="Szukaj nadawcy lub tematu">
      <select id="category" aria-label="Typ wiadomości">
        <option value="">Poczta poza Triage</option><option value="candidate">Kandydaci do kosza</option><option value="protected">Zachowaj</option><option value="review">Do przejrzenia</option><option value="triage">Triage</option>
      </select>
      <select id="attachment-size" aria-label="Wiadomości z dużymi załącznikami">
        <option value="">Bez filtra załączników</option>
        <option value="1">Z załącznikiem · ponad 1 MB</option>
        <option value="5">Z załącznikiem · ponad 5 MB</option>
        <option value="10">Z załącznikiem · ponad 10 MB</option>
      </select>
      <select id="sort" aria-label="Sortuj nadawców">
        <option value="count">Najwięcej wiadomości</option><option value="size">Największy łączny rozmiar</option><option value="message-size">Największa wiadomość</option><option value="alpha">Alfabetycznie (A–Z)</option><option value="date">Po dacie (od najnowszej)</option>
      </select>
    </div>
    <div id="groups"></div>
  </section>
  </div>
  <section id="subscriptions-view" class="panel subscriptions" hidden>
    <h2>Zarządzaj subskrypcjami</h2>
    <p id="catalog-period"></p>
    <div class="actions catalog-tools">
      <button id="scan-current" type="button" class="secondary">Szukaj w wybranym okresie</button>
      <button id="scan-promotions" type="button" class="secondary">Szukaj starszych promocji</button>
      <button id="scan-other" type="button" class="secondary">Przeszukaj też pozostałą pocztę</button>
      <button id="catalog-stop" type="button" class="secondary" hidden>Zatrzymaj</button>
    </div>
    <p id="catalog-history-range"></p>
    <p id="catalog-progress" role="status"></p>
    <div id="catalog-list"></div>
    <div id="catalog-actions" class="actions catalog-actions" aria-label="Akcje subskrypcji" hidden>
      <strong id="catalog-selection" aria-live="polite"></strong>
      <button id="catalog-unsubscribe" type="button">Wypisz zbiorczo</button>
      <button id="catalog-clear-selection" type="button" class="secondary">Odznacz wszystkie</button>
    </div>
  </section>
</main>
<aside id="bulk-bar" class="bulk-bar" aria-label="Akcje na zaznaczonych wiadomościach" hidden>
  <div id="bulk-selection" class="actions" hidden>
    <strong id="selection-count" aria-live="polite"></strong>
    <button id="bulk-trash" type="button" class="danger">Do kosza</button>
    <button id="bulk-triage" type="button">Triage</button>
    <button id="clear-selection" type="button" class="secondary">Odznacz wszystkie</button>
  </div>
  <div id="operation" class="operation" hidden>
    <span id="operation-spinner" class="spinner" aria-hidden="true"></span>
    <span id="queue-count" hidden></span>
    <span id="operation-label" class="operation-label" role="status"></span>
    <button id="operation-cancel" type="button" class="secondary" hidden>Zatrzymaj pobieranie</button>
    <button id="operation-dismiss" type="button" class="secondary" hidden>Zamknij</button>
  </div>
</aside>
<dialog id="confirm">
  <div class="dialog-title"><h2 id="confirm-title"></h2><button class="icon secondary" data-close="confirm" aria-label="Zamknij">×</button></div>
  <p id="confirm-summary"></p>
  <p id="confirm-effect"></p>
  <div id="sender-unsubscribe" hidden>
    <label><input id="also-unsubscribe" type="checkbox"> Spróbuj wypisać mnie z list nadawcy</label>
    <div id="sender-plans"></div>
  </div>
  <div id="protected-warning" hidden>
    <strong>Chronione wiadomości: <span id="protected-count"></span></strong>
    <label for="protected-confirm">Aby potwierdzić, wpisz <code id="protected-word">delete</code>.</label>
    <input id="protected-confirm" type="text" autocomplete="off" autocapitalize="off" spellcheck="false">
  </div>
  <div id="confirm-list" aria-label="Wiadomości według nadawcy"></div>
  <div class="actions bulk-confirm-actions"><button class="secondary" data-close="confirm">Anuluj</button><button id="commit">Potwierdź</button></div>
</dialog>
<dialog id="unsubscribe-dialog" aria-labelledby="unsubscribe-title">
  <div class="dialog-title"><h2 id="unsubscribe-title">Wypisz zbiorczo</h2></div>
  <p id="unsubscribe-summary"></p>
  <p id="unsubscribe-progress" role="status"></p>
  <div id="unsubscribe-list"></div>
  <div class="actions bulk-confirm-actions">
    <button id="unsubscribe-close" type="button" class="secondary">Zamknij</button>
    <button id="unsubscribe-commit" type="button" disabled>Potwierdź wypisanie</button>
  </div>
</dialog>
<script>
const day = 86_400_000;
const zone = "Europe/Warsaw";
const calendar = new Intl.DateTimeFormat("sv-SE", { timeZone: zone });
const offset = new Intl.DateTimeFormat("en-US", { timeZone: zone, timeZoneName: "longOffset" });
const daysByPeriod = { today: 1, week: 7, month: 30, year: 365 };
const baseQuery = "-in:sent -in:drafts -in:spam -in:trash";

function dayAt(value) {
  if (!/^\\d{4}-\\d{2}-\\d{2}$/.test(value)) throw new Error("Wybierz obie daty.");
  const utc = Date.parse(value + "T00:00:00Z");
  if (!Number.isFinite(utc) || new Date(utc).toISOString().slice(0, 10) !== value) {
    throw new Error("Podaj poprawne daty.");
  }
  return utc;
}

function warsawMidnight(utc) {
  let instant = utc;
  for (let adjustment = 0; adjustment < 2; adjustment++) {
    const name = offset.formatToParts(instant).find((part) => part.type === "timeZoneName").value;
    const parts = /^GMT([+-])(\\d{2}):(\\d{2})$/.exec(name);
    const minutes = parts ? (Number(parts[2]) * 60 + Number(parts[3])) * (parts[1] === "-" ? -1 : 1) : 0;
    instant = utc - minutes * 60_000;
  }
  return instant;
}

function recentDates(period, now = Date.now()) {
  const to = calendar.format(now);
  const from = dayAt(to) - (daysByPeriod[period] - 1) * day;
  return { from: new Date(from).toISOString().slice(0, 10), to };
}

function mailPeriod(from, to) {
  const first = dayAt(from);
  const last = dayAt(to);
  if (last < first) throw new Error("Data „Do” musi być równa lub późniejsza niż data „Od”.");
  const start = warsawMidnight(first);
  const end = warsawMidnight(last + day);
  const dateLabel = (value) => value.split("-").reverse().join(".");
  const label = from === to ? dateLabel(from) : dateLabel(from) + " – " + dateLabel(to);
  // Fetch the boundary second as well, then apply the exact interval to internalDate.
  const query = baseQuery + " after:" + (start / 1000 - 1) + " before:" + (end / 1000);
  return { label, start, end, query };
}
const protectedSubject = /\\b(?:security|secure|password|verification|verify|sign[- ]?in|log[- ]?in|authentication|access|invitation|invite|account created|confirm your (?:account|email)|invoice|receipt|billing|payment|contract|agreement|terms|privacy (?:policy|notice)|renewal|welcome to|credentials|activation|subscription confirmed|order confirmation|two.factor|recovery|new login|passkey|api key|ssh key)\\b|aktywac|kod dostępu|rejestrac|potwierdzenie|polityk|dokument|bezpiecz|weryfik|hasło|logowan|zalogo|dostęp|zaprosz|założen|faktur|płatnoś|opłacon|umow|regulamin|wyciąg|odnowien|potwierdź (?:swoje dane|konto|adres)/i;

function normalizeSender(value) {
  const address = value.match(/<([^<>]+)>\\s*$/)?.[1] || value;
  const email = /[A-Z0-9.!#$%&'*+/=?^_\`{|}~-]+@[A-Z0-9.-]+\\.[A-Z]{2,}/i.exec(address)?.[0]?.toLowerCase();
  const name = (email ? value.slice(0, value.toLowerCase().lastIndexOf(email)) : "").replace(/["<]/g, "").trim();
  return { email: email ?? "Nieznany adres", name: name || email || "Nieznany nadawca" };
}

function classify(row) {
  if (row.starred || protectedSubject.test(row.subject)) return ["Chronione i oznaczone gwiazdką", "protected"];
  if (row.triage) return ["Triage", "triage"];
  if (/(?:^|@|\\.)render\\.com$|(?:^|@|\\.)cloudflare\\.com$/i.test(row.email) && /\\b(?:build|deploy(?:ment)?)\\s+failed\\b|\\bfailed\\s+(?:build|deploy(?:ment)?)\\b/i.test(row.subject)) {
    return ["Nieudane buildy lub wdrożenia", "candidate"];
  }
  if (row.email === "jobalerts-noreply@linkedin.com") return ["Alerty ofert pracy", "review"];
  if (/dependabot/i.test(row.subject)) return ["Alerty Dependabot", "review"];
  if (row.newsletter) return ["Wiadomości z listy mailingowej", "review"];
  if (row.promotions) return ["Promocje", "review"];
  return ["Pozostałe", "review"];
}

function gmailBase(account) {
  const url = new URL("https://mail.google.com/mail/");
  if (account) url.searchParams.set("authuser", account);
  return url.href;
}

function gmailSearch(query, account) {
  return gmailBase(account) + "#search/" + encodeURIComponent(query);
}

function formatSize(value) {
  if (value === 0) return "0 B";
  const units = ["B", "KB", "MB", "GB"];
  const unit = Math.min(units.length - 1, Math.floor(Math.log(value) / Math.log(1000)));
  return new Intl.NumberFormat("pl-PL", { maximumFractionDigits: 1 }).format(value / 1000 ** unit) + " " + units[unit];
}
const $ = (id) => document.getElementById(id);
const initialAccount = __INITIAL_MAILBOX_JSON__;
let account = "";
let rows = [], activePeriod = null, incomplete = false, busy = false;
let customDates = recentDates("month");
let pending = null;
const selected = new Set();
// One FIFO per tab. Only confirmed snapshots own message IDs.
const mailQueue = [];
const reserved = new Set();
const senderLookups = new Map();
const locked = row => reserved.has(row.id) || senderLookups.get(row.email) === "all";

const openSenders = new Set();
const openGroups = new Set();
const localeDate = new Intl.DateTimeFormat("pl-PL", { day: "numeric", month: "short", timeZone: "Europe/Warsaw" });
const categoryLabels = { candidate: "Do kosza?", protected: "Zachowaj", review: "Przejrzyj", triage: "Triage" };

function element(tag, text, className) {
  const node = document.createElement(tag);
  if (text) node.textContent = text;
  if (className) node.className = className;
  return node;
}

function link(text, href, className) {
  const node = element("a", text, className);
  node.href = href;
  node.target = "_blank";
  node.rel = "noopener noreferrer";
  return node;
}

function button(text, handler, className = "secondary") {
  const node = element("button", text, className);
  node.type = "button";
  node.addEventListener("click", handler);
  return node;
}

function status(message, error = false, id = "status") {
  const node = $(id);
  node.textContent = message;
  node.hidden = !message;
  node.classList.toggle("error", error);
}

function setBusy(value) {
  busy = value;
  updateControls();
}

function updateControls() {
  const hold = busy || mailQueue.length > 0;
  $("refresh").disabled = hold;
  $("attachment-size").disabled = hold;
  $("category").querySelector('[value="triage"]').disabled = mailQueue.length > 0;
  $("view-subscriptions").disabled = mailQueue.length > 0;
  $("inbox").inert = busy && $("stop").hidden;
  $("period").disabled = hold;
  $("date-from").disabled = hold || $("period").value !== "custom";
  $("date-to").disabled = hold || $("period").value !== "custom";
  $("apply-period").disabled = hold;
  confirmState();
  updateSelection();
  $("show-changes").disabled = hold;
  renderSource();
  $("clear-cache").disabled = clearing || (hold && $("stop").hidden);
  $("inbox").setAttribute("aria-busy", String(busy));
  updateCatalogControls();
}

function getPeriod() {
  const dates = $("period").value === "custom" ? customDates : recentDates($("period").value);
  return mailPeriod(dates.from, dates.to);
}

async function waitForBudget(ms, message, cancellable, report = status) {
  const until = Date.now() + ms;
  while (Date.now() < until) {
    if (cancellable && stopped) return;
    const left = until - Date.now();
    report(message + " · wznowienie za " + Math.ceil(left / 1000) + " s");
    await new Promise(resolve => setTimeout(resolve, Math.min(1000, left)));
  }
}

async function fetchPage(request, count, report = status) {
  let failures = 0;
  while (!stopped) {
    try {
      const page = await request();
      if (!page.wait) return page;
      await waitForBudget(page.wait, "Pobrano " + count + " · przerwa dla Gmaila", true, report);
    } catch (error) {
      const reason = String(error.message || error);
      if (!/per minute|rate limit|429|zbyt wiele żądań/i.test(reason) || failures >= 4) throw error;
      const delay = Math.min(65000, 10000 * 2 ** failures) + Math.random() * 1000;
      failures++;
      await waitForBudget(delay, "Pobrano " + count + " · limit Gmaila", true, report);
    }
  }
  return null;
}

function rpc(call) {
  return new Promise((resolve, reject) => {
    call(google.script.run.withSuccessHandler(resolve).withFailureHandler(reject));
  });
}

let stopped = false;
let stale = false;
let syncing = null;
let clearing = false;
let db;
let channel;
let nextView = false;
let saved = {ranges:[]};
let cached = new Map();
const senderHistory = new Map();
const triageRows = new Map();
let attachmentIds = new Set();
let attachmentRows = new Map();

function matchesAttachments(row) {
  return !$("attachment-size").value || (attachmentIds.has(row.id) &&
    row.date >= activePeriod.start && row.date < activePeriod.end);
}

async function searchAttachments() {
  if (busy || !activePeriod) return;
  const mb = Number($("attachment-size").value);
  if (!mb) return;
  const period = activePeriod;
  const triage = $("category").value === "triage";
  const known = new Set(viewRows().filter(row => row.triage === triage &&
    row.date >= period.start && row.date < period.end).map(row => row.id));
  const ids = new Set();
  const found = new Map();
  let cursor = "";
  stopped = false;
  setBusy(true);
  const progress = message => setOperation(message, {cancel:true});
  progress("Wyszukuję duże wiadomości z załącznikami…");
  try {
    do {
      const page = await fetchPage(() => rpc(run => run.listAttachmentIds(period.start, period.end, mb, triage, cursor)), ids.size, progress);
      if (!page || stopped) break;
      for (const id of page.ids) ids.add(id);
      cursor = page.next;
    } while (cursor);
    const missing = [...ids].filter(id => !known.has(id));
    for (let offset = 0; offset < missing.length && !stopped; offset += 25) {
      const result = await fetchPage(() => rpc(run => run.readChanged(missing.slice(offset, offset + 25))), found.size, progress);
      if (!result || stopped) break;
      for (const row of result.items) {
        if (attachmentRows.has(row.id)) attachmentRows.set(row.id, row);
        if (row.date >= period.start && row.date < period.end && row.triage === triage) found.set(row.id, row);
      }
      progress("Pobrano metadane: " + found.size + " / " + missing.length);
    }
    attachmentIds = ids;
    attachmentRows = found;
    trimSelection();
    const count = viewRows().filter(row => matchesAttachments(row) && row.triage === triage).length;
    setOperation(stopped ? "Wstrzymano wyszukiwanie. Widoczne wyniki są częściowe." :
      "Znaleziono dużych wiadomości z załącznikami: " + count, {finished:true});
  } catch (error) {
    setOperation("Nie udało się wyszukać załączników. " + error.message, {finished:true, error:true});
  } finally {
    setBusy(false);
    render();
  }
}

function trimSelection() {
  const available = new Set(viewRows().map(row => row.id));
  for (const id of selected) if (!available.has(id)) selected.delete(id);
}

let legacyTriageIds = [];

function viewRows() {
  const combined = new Map(rows.map(row => [row.id, row]));
  for (const history of senderHistory.values()) {
    for (const [id, row] of history.items) if (!combined.has(id)) combined.set(id, row);
  }
  for (const [id, row] of triageRows) combined.set(id, row);
  if ($("attachment-size").value) {
    for (const [id, row] of attachmentRows) combined.set(id, row);
  }
  return [...combined.values()];
}

function queueMail(task) {
  if (busy || stale || !activePeriod) return;
  if (task.email) {
    if (senderLookups.has(task.email)) return;
    senderLookups.set(task.email, task.kind);
  }
  for (const row of task.items || []) {
    reserved.add(row.id);
    selected.delete(row.id);
  }
  mailQueue.push(task);
  updateQueue();
  if (mailQueue.length === 1) drainMailQueue();
}

function updateQueue() {
  $("queue-count").hidden = mailQueue.length < 2;
  $("queue-count").textContent = "W kolejce: " + (mailQueue.length - 1);
  updateControls();
}

async function drainMailQueue() {
  while (mailQueue.length) {
    const task = mailQueue[0];
    stopped = false;
    try {
      if (!stale) await task.run();
    } catch (error) {
      setOperation(error.message, {finished:true, error:true});
    } finally {
      if (task.email) senderLookups.delete(task.email);
      for (const row of task.items || []) reserved.delete(row.id);
      mailQueue.shift();
      updateQueue();
    }
  }
}

function requestHistory(sender, all = false) {
  queueMail({email:sender.email, kind:all ? "all" : "history",
    run:() => loadSenderHistory(sender, all)});
}

async function loadSenderHistory(sender, all) {
  if (busy || stale) return;
  // A destructive preview always starts a fresh, complete scan, independent of filters.
  const history = (!all && senderHistory.get(sender.email)) || {items:new Map(), cursor:"", complete:false};
  if (!all) senderHistory.set(sender.email, history);
  setOperation("Pobieram całą historię · " + sender.name, {cancel:true});
  try {
    do {
      let result;
      try {
        result = await fetchPage(() => rpc(run => run.readSenderPage(sender.email, history.cursor)),
          history.items.size, message => setOperation(message, {cancel:true}));
      } catch (error) {
        if (!history.cursor || !/page.?token|token.*invalid/i.test(error.message || "")) throw error;
        // Restart on a fresh page token only when the user asks to resume.
        history.cursor = "";
        throw new Error("Gmail wygasił sesję pobierania. Kliknij „Wznów historię nadawcy”.");
      }
      if (!result) break;
      for (const row of result.items) history.items.set(row.id, row);
      history.cursor = result.next;
      history.complete = !result.next;
      setOperation("Pobrano " + history.items.size + " · " + sender.name, {cancel:true});
    } while (!history.complete && !stopped);
    if (all) {
      if (stopped || !history.complete || stale) {
        setOperation("Przerwano pobieranie. Nic nie usunięto.", {finished:true});
        return;
      }
      await previewSender(sender, [...history.items.values()]);
      return;
    }
    setOperation(history.complete ? "Wczytano historię · " + sender.name :
      "Wstrzymano historię · " + sender.name, {finished:true});
  } catch (error) {
    setOperation("Przerwano pobieranie. " + error.message, {finished:true, error:true});
  } finally {
    if (!all) {
      const viewport = captureSenderPosition();
      render();
      restoreSenderPosition(viewport);
    }
  }
}

function hideSenderHistory(email) {
  const history = senderHistory.get(email);
  if (!history) return;
  const baseIds = new Set(rows.map(row => row.id));
  for (const id of history.items.keys()) if (!baseIds.has(id)) selected.delete(id);
  senderHistory.delete(email);
  for (const [id, row] of triageRows) {
    if (row.email === email && (row.date < activePeriod.start || row.date >= activePeriod.end)) {
      triageRows.delete(id);
      selected.delete(id);
    }
  }
  render();
}

function updateSenderHistory(items, removed) {
  for (const history of senderHistory.values()) {
    for (const id of removed) history.items.delete(id);
  }
  for (const row of items) {
    const history = senderHistory.get(row.email);
    if (history) history.items.set(row.id, row);
  }
}



function openCache(name) {
  return new Promise((resolve, reject) => {
    const request = indexedDB.open(name, 1);
    request.onupgradeneeded = () => {
      request.result.createObjectStore("messages", {keyPath:"id"});
      request.result.createObjectStore("state");
    };
    request.onsuccess = () => resolve(request.result);
    request.onerror = () => reject(request.error);
  });
}

function cacheTransaction(mode, use) {
  if (!db) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const tx = db.transaction(["messages", "state"], mode);
    const result = use(tx.objectStore("messages"), tx.objectStore("state"));
    tx.oncomplete = () => resolve(result);
    tx.onabort = () => reject(tx.error || new Error("Przerwano zapis lokalnych danych."));
  });
}

async function loadCache() {
  if (!db) return;
  const [messages, state] = await cacheTransaction("readonly", (mail, meta) => [mail.getAll(), meta.get("sync")]);
  legacyTriageIds = messages.result.filter(row => row.triage).map(row => row.id);
  cached = new Map(messages.result.filter(row => !row.triage).map(row => [row.id, row]));
  saved = state.result || {ranges:[]};
}

async function commitCache(next, items = [], removed = [], reset = false) {
  const evicted = new Set([...removed, ...legacyTriageIds]);
  const inboxItems = [];
  for (const row of items) {
    if (row.triage) evicted.add(row.id);
    else inboxItems.push(row);
  }
  await cacheTransaction("readwrite", (mail, meta) => {
    if (reset) mail.clear();
    for (const id of evicted) mail.delete(id);
    for (const row of inboxItems) mail.put(row);
    meta.put(next, "sync");
  });
  legacyTriageIds = [];
  if (reset) cached.clear();
  for (const id of evicted) cached.delete(id);
  for (const row of inboxItems) cached.set(row.id, row);
  saved = next;
}

function withCacheLock(task) {
  return db ? navigator.locks.request(db.name, task) : task();
}

function mergedRanges(ranges) {
  const merged = [];
  for (const range of [...ranges].sort((a, b) => a.start - b.start)) {
    const last = merged[merged.length - 1];
    if (last && last.end >= range.start) last.end = Math.max(last.end, range.end);
    else merged.push({...range});
  }
  return merged;
}

function missingRanges(period, ranges) {
  let start = period.start;
  const gaps = [];
  for (const range of ranges) {
    if (range.end <= start) continue;
    if (range.start >= period.end) break;
    if (range.start > start) gaps.push({start, end:range.start});
    start = Math.max(start, range.end);
  }
  if (start < period.end) gaps.push({start, end:period.end});
  return gaps;
}

function cachedRows(period) {
  return [...cached.values()].filter(row => row.date >= period.start && row.date < period.end);
}

function isCovered(period) {
  return !missingRanges(period, saved.ranges).length;
}

function showCached(period) {
  if (activePeriod?.start !== period.start || activePeriod?.end !== period.end) {
    selected.clear();
    attachmentIds.clear();
    attachmentRows.clear();
  }
  activePeriod = period;
  rows = cachedRows(period);
  incomplete = !isCovered(period);
  stageView(false);
  const available = new Set(viewRows().map(row => row.id));
  for (const id of selected) if (!available.has(id)) selected.delete(id);
  render();
}

function stageView(value) {
  nextView = value;
  $("show-changes").hidden = !value;
}

function differsFromView(period) {
  const incoming = cachedRows(period);
  return incoming.length !== rows.length || incomplete === isCovered(period) ||
    rows.some(row => {
      const next = cached.get(row.id);
      return !next || Object.keys(next).some(key => next[key] !== row[key]);
    });
}

function showChanges() {
  if (busy || !nextView || !activePeriod) return;
  const visible = [...$("groups").children].find(node => node.dataset.sender &&
    node.getBoundingClientRect().bottom > 0);
  const offset = visible?.getBoundingClientRect().top;
  showCached(activePeriod);
  status("");
  if (!visible) return;
  const sameSender = [...$("groups").children].find(node => node.dataset.sender === visible.dataset.sender);
  if (sameSender) window.scrollBy(0, sameSender.getBoundingClientRect().top - offset);
}

function reportMailSync(message) {
  status("Synchronizacja okresu · " + message);
}

async function syncHistory(period) {
  let cursor = "";
  do {
    const page = await fetchPage(() => rpc(run => run.changeHistory(saved.historyId, cursor)), cachedRows(period).length, reportMailSync);
    if (!page || stopped) return;
    if (page.expired) return "expired";
    for (let offset = 0; offset < page.ids.length; offset += 25) {
      const result = await fetchPage(() => rpc(run => run.readChanged(page.ids.slice(offset, offset + 25))), cachedRows(period).length, reportMailSync);
      if (!result || stopped) return;
      const pendingRange = saved.pending;
      const ranges = pendingRange ? [...saved.ranges, pendingRange] : saved.ranges;
      const items = result.items.filter(row => row.triage || ranges.some(range => row.date >= range.start && row.date < range.end));
      await commitCache(saved, items, result.removed);
      for (const id of result.removed) {
        triageRows.delete(id);
        attachmentRows.delete(id);
        attachmentIds.delete(id);
      }
      for (const row of result.items) {
        if (attachmentRows.has(row.id)) attachmentRows.set(row.id, row);
        if (row.triage && (triageRows.has(row.id) || senderHistory.has(row.email) ||
            (activePeriod && row.date >= activePeriod.start && row.date < activePeriod.end))) triageRows.set(row.id, row);
        else triageRows.delete(row.id);
      }
      updateSenderHistory(result.items, result.removed);
    }
    cursor = page.next;
    if (!cursor && page.historyId) await commitCache({...saved, historyId:page.historyId});
  } while (!stopped && cursor);
}

async function fillRange(range, period) {
  const checkpoint = saved.pending;
  let cursor = checkpoint?.start === range.start && checkpoint.end === range.end ? checkpoint.cursor : "";
  let restarted = false;
  do {
    let page;
    try {
      page = await fetchPage(() => rpc(run => run.readPage(range.start, range.end, cursor)), cachedRows(period).length, reportMailSync);
    } catch (error) {
      if (!cursor || restarted || !/page.?token|token.*invalid/i.test(error.message || "")) throw error;
      cursor = "";
      restarted = true;
      continue;
    }
    if (!page || stopped) return;
    cursor = page.next;
    const next = cursor ? {...saved, pending:{...range, cursor}} :
      {...saved, pending:null, ranges:mergedRanges([...saved.ranges, range])};
    await commitCache(next, page.items);
    reportMailSync("Wczytano w wybranym okresie: " + cachedRows(period).length);
  } while (!stopped && cursor);
}

async function prepareCache() {
  if (account) return;
  account = initialAccount || (await rpc(run => run.mailboxInfo())).account;
  try {
    if (navigator.locks) db = await openCache("porzadek-gmail:" + account);
  } catch {
    db = undefined;
  }
  if (db && typeof BroadcastChannel !== "undefined") {
    channel = new BroadcastChannel(db.name);
    channel.onmessage = async () => {
      stopped = true;
      if (syncing) await syncing;
      await withCacheLock(async () => {
        await loadCache();
        if (saved.paused) resetView();
      });
    };
  }
}

function refresh(manual = false) {
  if (busy || clearing || mailQueue.length) return;
  const period = getPeriod();
  $("stop").hidden = false;
  setBusy(true);
  stopped = false;
  stale = true;
  $("stop").hidden = false;
  $("clear-cache").disabled = false;
  status("Sprawdzam zapisane wiadomości…");
  syncing = (async () => {
    try {
      await prepareCache();
      // Read a committed snapshot before waiting for another tab or a Gmail RPC.
      await loadCache();
      if (stopped) return;
      if (saved.paused && !manual) {
        resetView();
        return;
      }
      const samePeriod = activePeriod?.start === period.start && activePeriod?.end === period.end;
      if (!samePeriod && (saved.ranges.length || cached.size)) showCached(period);
      await withCacheLock(async () => {
        await loadCache();
        if (stopped) return;
        if (saved.paused && !manual) {
          resetView();
          return;
        }
        if (saved.cacheVersion !== 2) {
          // The active-mail search changed; old incomplete search tokens cannot be reused.
          await commitCache({...saved, cacheVersion:2, pending:null});
        } else if (legacyTriageIds.length) await commitCache(saved);
        if (saved.historyId && await syncHistory(period) === "expired") {
          await commitCache({ranges:[]}, [], [], true);
          senderHistory.clear();
          triageRows.clear();
          status("Historia Gmaila wygasła. Odbudowuję kopię dla wybranego okresu.");
        }
        if (stopped) return;
        if (!saved.historyId) {
          const info = await rpc(run => run.mailboxInfo());
          if (stopped) return;
          await commitCache({...saved, paused:false, historyId:info.historyId});
        }
        const gaps = missingRanges(period, saved.ranges);
        for (const range of gaps) {
          if (stopped) break;
          await fillRange(range, period);
        }
        if (gaps.length && !stopped && await syncHistory(period) === "expired") {
          await commitCache({ranges:[]}, [], [], true);
          senderHistory.clear();
          triageRows.clear();
          throw new Error("Historia Gmaila wygasła podczas pobierania. Kliknij „Pobierz dane”.");
        }
        if (!stopped) await commitCache({...saved, updatedAt:Date.now()});
        if (clearing) return;
        stale = false;
        const showingPeriod = activePeriod?.start === period.start && activePeriod?.end === period.end;
        if (!showingPeriod || !rows.length) showCached(period);
        else stageView(differsFromView(period));
        renderSource();
        status(stopped ? "Zatrzymano synchronizację. Ukończone partie są dostępne." :
          nextView ? "Zakończono synchronizację. Kliknij „Pokaż zmiany”, aby zaktualizować widok." :
          db ? "" : "Pamięć lokalna jest niedostępna. Wyniki są dostępne w tej karcie.");
      });
    } catch (error) {
      if (!clearing) {
        refreshLabel();
        status("Synchronizacja nie powiodła się. " + (error?.message || String(error)) +
          " Zmiany poczty są zablokowane. Kliknij „" + $("refresh").textContent + "”, aby ponowić.", true);
      }
    } finally {
      $("stop").hidden = true;
      setBusy(false);
      refreshLabel();
      renderSource();
    }
    if (!stopped && activePeriod) {
      if ($("attachment-size").value) await searchAttachments();
      else if ($("category").value === "triage") await loadTriage();
    }
  })();
}

function refreshLabel() {
  $("refresh").textContent = saved.paused || !activePeriod ? "Pobierz dane" : "Odśwież";
}

function resetView() {
  stageView(false);
  subscriptions.clear();
  selectedLists.clear();
  scannedSegments.clear();
  renderCatalog();
  activePeriod = null;
  rows = [];
  senderHistory.clear();
  triageRows.clear();
  attachmentIds.clear();
  attachmentRows.clear();
  incomplete = false;
  selected.clear();
  setOperation("");
  openSenders.clear();
  openGroups.clear();
  stale = true;
  refreshLabel();
  $("empty-copy").textContent = "Kliknij „Pobierz dane”, żeby rozpocząć synchronizację.";
  status("Wyczyszczono lokalne dane panelu.");
  render();
}

async function clearLocalData() {
  if (mailQueue.length || clearing || (busy && $("stop").hidden)) return;
  if (!confirm("Usunąć lokalną kopię metadanych z tego profilu przeglądarki?")) return;
  clearing = true;
  stopped = true;
  $("clear-cache").disabled = true;
  try {
    if (syncing) await syncing;
    setBusy(true);
    await prepareCache();
    await withCacheLock(async () => {
      await commitCache({ranges:[], paused:true}, [], [], true);
    });
    resetView();
    channel?.postMessage("cleared");
  } catch (error) {
    status("Nie udało się wyczyścić lokalnych danych. " + error.message, true);
  } finally {
    clearing = false;
    setBusy(false);
  }
}
async function loadTriage() {
  if (busy || !activePeriod) return;
  const period = activePeriod;
  setBusy(true);
  stopped = false;
  const items = new Map();
  let cursor = "";
  const progress = text => setOperation(text, {cancel:true});
  progress("Pobieram Triage z Gmaila…");
  try {
    do {
      const page = await fetchPage(() => rpc(run => run.readTriagePage(period.start, period.end, cursor)),
        items.size, progress);
      if (!page) break;
      for (const row of page.items) items.set(row.id, row);
      cursor = page.next;
      progress("Pobrano z Triage: " + items.size);
    } while (cursor && !stopped);
    if (!stopped) {
      for (const [id, row] of triageRows) {
        if (row.date >= period.start && row.date < period.end) triageRows.delete(id);
      }
      // Remove stale Triage records from sender histories in the verified range.
      for (const history of senderHistory.values()) {
        for (const [id, row] of history.items) {
          if (row.triage && row.date >= period.start && row.date < period.end) history.items.delete(id);
        }
      }
    }
    for (const [id, row] of items) triageRows.set(id, row);
    if (items.size) {
      rows = rows.filter(row => !items.has(row.id));
      updateSenderHistory([], new Set(items.keys()));
      render();
      await withCacheLock(async () => {
        await loadCache();
        if (saved.paused) resetView();
        else await commitCache(saved, [], items.keys());
      });
    }
    setOperation(stopped ? "Wstrzymano pobieranie Triage." : "Wczytano Triage: " + items.size, {finished:true});
  } catch (error) {
    setOperation("Nie udało się odczytać Triage. " + error.message, {finished:true, error:true});
  } finally {
    setBusy(false);
    render();
  }
}
function grouped() {
  const filter = $("filter").value.trim().toLocaleLowerCase("pl");
  const category = $("category").value;
  const senders = new Map();
  for (const row of viewRows()) {
    if (!matchesAttachments(row)) continue;
    const [name, kind] = classify(row);
    if (category === "triage" ? !row.triage : row.triage || (category && kind !== category)) continue;
    if (filter && ![row.name, row.email, row.subject, name].some((value) => value.toLocaleLowerCase("pl").includes(filter))) continue;
    if (!senders.has(row.email)) senders.set(row.email, { name: row.name, email: row.email, items: [], groups: new Map() });
    const sender = senders.get(row.email);
    sender.items.push(row);
    if (!sender.groups.has(name)) sender.groups.set(name, { name, kind, items: [] });
    sender.groups.get(name).items.push(row);
  }
  const metric = $("sort").value;
  const score = (entry) => {
    if (metric === "alpha") return 0;
    if (metric === "message-size") return entry.items.reduce((max, row) => Math.max(max, row.bytes), 0);
    if (metric === "size") return entry.items.reduce((sum, row) => sum + row.bytes, 0);
    if (metric === "date") return entry.items.reduce((latest, row) => Math.max(latest, row.date), 0);
    return entry.items.length;
  };
  return [...senders.values()].sort((a, b) => score(b) - score(a) || a.name.localeCompare(b.name, "pl") || a.email.localeCompare(b.email));
}

function findMessage(row) {
  if (row.messageId && !/[\\s<>]/.test(row.messageId)) {
    return gmailSearch("rfc822msgid:" + row.messageId, account);
  }
  return gmailSearch((senderHistory.has(row.email) ? baseQuery : activePeriod?.query || baseQuery) + " from:" + row.email, account);
}

function gmailMessage(row) {
  return row.threadId ? gmailBase(account) + "#all/" + encodeURIComponent(row.threadId) : findMessage(row);
}

function messageList(group, key, canWrite) {
  const details = element("details", "", "messages");
  details.open = openGroups.has(key);
  details.append(element("summary", "Pokaż wiadomości (" + group.items.length + ")"));
  function loadMessages() {
    if (details.childElementCount > 1) return;
    const bySize = $("sort").value === "message-size";
    const items = [...group.items].sort((a, b) => bySize ? b.bytes - a.bytes || b.date - a.date : b.date - a.date);
    for (const row of items) {
      const line = element("div", "", "message");
      if (canWrite) {
        const checkbox = element("input");
        checkbox.type = "checkbox";
        checkbox.dataset.message = row.id;
        checkbox.disabled = locked(row);
        checkbox.checked = selected.has(row.id);
        checkbox.setAttribute("aria-label", "Zaznacz: " + row.subject);
        checkbox.addEventListener("change", () => {
          if (checkbox.checked) selected.add(row.id);
          else selected.delete(row.id);
          updateSelection();
        });
        line.append(checkbox);
      }
      line.append(link(row.subject, gmailMessage(row)), element("small", [row.date ? localeDate.format(row.date) : "", bySize ? formatSize(row.bytes) : ""].filter(Boolean).join(" · ")));
      details.append(line);
    }
  }
  if (details.open) loadMessages();
  details.addEventListener("toggle", () => {
    if (details.open) {
      openGroups.add(key);
      loadMessages();
    } else {
      openGroups.delete(key);
    }
  });
  return details;
}

function typeSection(sender, group, canWrite) {
  const key = sender.email + "|" + group.name;
  const section = element("section", "", "type");
  const top = element("div", "", "type-row");
  const head = element("div", "", "type-head");
  head.append(element("h3", group.name), element("span", categoryLabels[group.kind], "badge " + group.kind));
  if (canWrite) {
    const label = element("label", "", "group-select");
    const checkbox = element("input");
    checkbox.type = "checkbox";
    checkbox.dataset.group = "";
    section.selectionRows = group.items;
    checkbox.addEventListener("change", () => {
      for (const {id} of section.selectionRows) {
        if (checkbox.checked) selected.add(id);
        else selected.delete(id);
      }
      updateSelection();
    });
    label.append(checkbox, document.createTextNode("Zaznacz grupę"));
    head.append(label);
  }
  const actions = element("div", "", "actions");
  if (group.kind !== "protected" && canWrite) {
    const blocked = () => group.items.some(locked);
    if (group.kind !== "triage") actions.append(mutationButton("Do Triage", () => propose("triage", group, sender), blocked));
    actions.append(mutationButton("Do kosza", () => propose("trash", group, sender), blocked));
  }
  if (group.items.some((row) => row.newsletter)) {
    const sample = group.items.find((row) => row.newsletter);
    actions.append(link("Wypisz w Gmailu", gmailMessage(sample), "button secondary"));
    if (sample.threadId) actions.append(link("Wyszukaj w Gmailu", findMessage(sample)));
  }
  top.append(head, actions);
  section.append(top, messageList(group, key, canWrite));
  return section;
}

function renderSource() {
  $("source").textContent = (activePeriod ?? getPeriod()).label + (account ? " · " + account : "") +
    (incomplete ? " · wyniki częściowe" : "") +
    (saved.updatedAt && activePeriod ? " · synchronizacja " + new Date(saved.updatedAt).toLocaleString("pl-PL", {timeZone:"Europe/Warsaw"}) : "");
  $("source").title = $("source").textContent;
  for (const control of $("groups").querySelectorAll("[data-mutation]")) {
    control.disabled = busy || stale || control.blocked();
  }
}

function mutationButton(text, handler, blocked = () => false) {
  const control = button(text, handler);
  control.dataset.mutation = "";
  control.blocked = blocked;
  control.disabled = busy || stale || blocked();
  return control;
}

function senderPanels() {
  return [...$("groups").children].filter(node => node.dataset.sender);
}

function constrainOpenSenders(email) {
  if (!$("single-thread").checked) return;
  for (const panel of senderPanels()) {
    if (panel.dataset.sender !== email) panel.open = false;
  }
  openSenders.clear();
  if (email) openSenders.add(email);
}

function onSenderToggle(panel) {
  // A render may detach a panel before its queued toggle event arrives.
  if (!panel.isConnected) return;
  const email = panel.dataset.sender;
  if (panel.open) {
    if (openSenders.has(email)) return;
    constrainOpenSenders(email);
    openSenders.add(email);
  } else {
    openSenders.delete(email);
  }
}

function continueReview(previousOrder, sender, groupName, top) {
  const remaining = grouped();
  const current = remaining.find(entry => entry.email === sender);
  if (current?.groups.has(groupName)) return null;
  const index = previousOrder.indexOf(sender);
  const candidates = [...previousOrder.slice(index + 1), ...previousOrder.slice(0, index).reverse()];
  const next = candidates.find(email => remaining.some(entry => entry.email === email));
  openSenders.delete(sender);
  if (!next) return null;
  constrainOpenSenders(next);
  openSenders.add(next);
  return {email:next, top};
}

function focusSender(target) {
  if (!target) return;
  const panel = senderPanels().find(node => node.dataset.sender === target.email);
  const summary = panel?.firstElementChild;
  if (!summary) return;
  summary.focus({preventScroll:true});
  const offset = Math.min(Math.max(target.top, 8), Math.max(8, window.innerHeight - summary.offsetHeight - 8));
  window.scrollBy(0, summary.getBoundingClientRect().top - offset);
}

function render() {
  const hasData = Boolean(activePeriod);
  const canWrite = hasData;
  $("empty").hidden = hasData;
  $("summary").hidden = !hasData;
  $("inbox").hidden = !hasData;
  renderSource();
  if (!hasData) { updateSelection(); return; }
  const groups = grouped();
  const displayed = groups.flatMap(group => group.items);
  $("total").textContent = displayed.length;
  $("senders").textContent = groups.length;
  $("candidates").textContent = displayed.filter((row) => classify(row)[1] === "candidate").length;
  $("size").textContent = formatSize(displayed.reduce((sum, row) => sum + row.bytes, 0));
  const output = $("groups");
  output.replaceChildren();
  if (!groups.length) output.append(element("p", "Brak wiadomości w tym widoku.", "no-results"));
  for (const sender of groups) {
    const details = element("details", "", "sender");
    details.dataset.sender = sender.email;
    details.open = openSenders.has(sender.email);
    details.addEventListener("toggle", () => onSenderToggle(details));
    const summary = element("summary");
    const name = element("span", "", "sender-name");
    name.append(element("strong", sender.name));
    if (sender.name !== sender.email) name.append(element("small", sender.email));
    const count = element("span", "", "sender-count");
    count.append(element("strong", String(sender.items.length)), element("div", formatSize(sender.items.reduce((sum, row) => sum + row.bytes, 0)), "meta"));
    summary.append(name, count);
    const types = element("div", "", "types");
    const ordered = [...sender.groups.values()].sort((a, b) => Number(b.kind === "candidate") - Number(a.kind === "candidate") || b.items.length - a.items.length);
    for (const group of ordered) types.append(typeSection(sender, group, canWrite));
    if (sender.email.includes("@")) {
      const tools = element("div", "", "sender-history");
      const history = senderHistory.get(sender.email);
      const actions = element("span", "", "sender-actions");
      const loading = () => senderLookups.has(sender.email);
      if (!history?.complete) {
        const load = mutationButton(history ? "Wznów historię" : "Pobierz całą historię", () => requestHistory(sender), loading);
        load.setAttribute("aria-label", load.textContent + " nadawcy");
        load.append(element("span", "nadawcy", "history-suffix"));
        actions.append(load);
      } else {
        tools.append(element("span", "Cała historia · " + sender.items.length + " w widoku", "meta"));
      }
      if (history) actions.append(mutationButton("Tylko wybrany okres", () => hideSenderHistory(sender.email), loading));
      const remove = mutationButton("Usuń wszystko", () => requestHistory(sender, true),
        () => loading() || mailQueue.some(task => task.senders?.has(sender.email)));
      remove.classList.add("remove-all");
      actions.append(remove);
      actions.addEventListener("click", event => event.preventDefault());
      summary.append(actions);
      tools.append(link("Wszystkie od nadawcy w Gmailu", gmailSearch(baseQuery + " from:" + sender.email, account)));
      types.append(tools);
    }
    details.append(summary, types);
    output.append(details);
  }
  updateSelection();
}

function updateSelection() {
  const items = viewRows().filter(row => selected.has(row.id));
  const senders = new Set(items.map(row => row.email)).size;
  $("selection-count").textContent = "Zaznaczono: " + items.length + " · nadawcy: " + senders;
  const blocked = busy || stale || items.some(locked);
  $("bulk-trash").disabled = blocked || !items.length;
  $("bulk-triage").disabled = blocked || !items.some(row => !row.triage);
  $("clear-selection").disabled = busy || !items.length;
  $("bulk-selection").hidden = !items.length;
  $("bulk-bar").hidden = dashboardView !== "mail" || (!items.length && $("operation").hidden);
  // Keep loaded message and group controls in sync without rebuilding the list.
  for (const section of $("groups").querySelectorAll(".type")) {
    const control = section.querySelector("input[data-group]");
    if (!control) continue;
    const group = section.selectionRows;
    control.disabled = group.some(locked);
    const count = group.filter(row => selected.has(row.id)).length;
    control.checked = count === group.length;
    control.indeterminate = count > 0 && count < group.length;
    for (const box of section.querySelectorAll("input[data-message]")) {
      box.checked = selected.has(box.dataset.message);
      box.disabled = reserved.has(box.dataset.message) || senderLookups.get(group[0].email) === "all";
    }
  }
}

function setOperation(message, {finished = false, error = false, cancel = false} = {}) {
  $("operation").hidden = !message;
  $("operation-label").textContent = message;
  $("operation-spinner").hidden = finished || !message;
  $("operation").classList.toggle("operation-error", error);
  $("operation-cancel").hidden = !cancel;
  $("operation-dismiss").hidden = !finished;
  $("bulk-bar").hidden = dashboardView !== "mail" || ($("bulk-selection").hidden && !message);
}

let dashboardView = "mail";
let catalogPeriod;
let scanningSegment = "";
const subscriptions = new Map();
const selectedLists = new Set();
const scannedSegments = new Map();

function showDashboardView(view) {
  dashboardView = view;
  const subscriptionsVisible = view === "subscriptions";
  $("mail-view").hidden = subscriptionsVisible;
  $("mail-options").hidden = subscriptionsVisible;
  $("period-form").hidden = subscriptionsVisible;
  $("subscriptions-view").hidden = !subscriptionsVisible;
  $("view-mail").setAttribute("aria-pressed", String(!subscriptionsVisible));
  $("view-subscriptions").setAttribute("aria-pressed", String(subscriptionsVisible));
  updateSelection();
  if (subscriptionsVisible) {
    const period = getPeriod();
    if (!catalogPeriod || catalogPeriod.start !== period.start || catalogPeriod.end !== period.end) {
      subscriptions.clear();
      selectedLists.clear();
      scannedSegments.clear();
      catalogPeriod = period;
    }
    renderCatalog();
    if (!busy && !scannedSegments.has("current")) scanSubscriptions("current");
  } else if (scanningSegment) {
    stopped = true;
    status("Kończę bieżącą partię subskrypcji…");
  }
}

function mergeSubscription(item) {
  let list = subscriptions.get(item.key);
  if (!list) {
    list = {...item, sample:[], ids:new Set(), latest:item.date};
    subscriptions.set(item.key, list);
  }
  const {id, name, sender, threadId, date, preference, previous} = item;
  if (date >= list.latest) {
    list.latest = date;
    list.name = name;
    list.sender = sender;
    list.threadId = threadId;
    list.id = id;
  }
  if (!list.ids.has(id)) {
    list.ids.add(id);
    list.sample.push({id, threadId, date, name, email:sender, preference});
    list.sample.sort((a,b) => b.preference - a.preference || b.date - a.date);
    if (list.sample.length > 3) list.sample.length = 3;
  }
  list.preference = Math.max(list.preference, preference);
  if (previous) {
    list.previous = previous;
    selectedLists.delete(list.key);
  }
}

function subscriptionRange(segment) {
  if (segment === "current") return catalogPeriod;
  // Full Warsaw calendar days. Stop where the last 30 days begin, optionally skipping a wider already selected period.
  const yearStart = recentDates("year").from;
  const older = mailPeriod(yearStart, yearStart);
  const month = mailPeriod(recentDates("month").from, recentDates("month").to);
  const end = catalogPeriod.end >= month.end
    ? Math.min(month.start, catalogPeriod.start)
    : month.start;
  return {start:older.start,end};
}

function scanButtonText(segment, start, resume, done) {
  const state = scannedSegments.get(segment);
  return state?.done ? done : state?.cursor ? resume : start;
}

function updateCatalogControls() {
  $("scan-current").textContent = scanButtonText("current", "Szukaj w wybranym okresie", "Wznów wybrany okres", "Odśwież listy z okresu");
  $("scan-promotions").textContent = scanButtonText("promotions", "Szukaj starszych promocji", "Wznów starsze promocje", "Starsze promocje przeszukane");
  $("scan-other").textContent = scanButtonText("other", "Przeszukaj też pozostałą pocztę", "Wznów pozostałą pocztę", "Pozostała starsza poczta przeszukana");
  for (const [segment, id] of [["current","scan-current"],["promotions","scan-promotions"],["other","scan-other"]]) {
    const period = catalogPeriod && subscriptionRange(segment);
    $(id).disabled = busy || !period || period.start >= period.end || (segment !== "current" && Boolean(scannedSegments.get(segment)?.done));
  }
  $("catalog-stop").hidden = !scanningSegment;
  $("catalog-clear-selection").disabled = busy || !selectedLists.size;
  $("catalog-unsubscribe").disabled = busy || !selectedLists.size;
  $("catalog-selection").textContent = "Zaznaczono list: " + selectedLists.size;
  $("catalog-actions").hidden = !selectedLists.size;
  for (const control of $("catalog-list").querySelectorAll("input[data-subscription]")) {
    const list = subscriptions.get(control.dataset.subscription);
    control.checked = selectedLists.has(control.dataset.subscription);
    control.disabled = busy || !list?.preference || Boolean(list?.previous);
  }
}

function renderCatalog() {
  if (!catalogPeriod) {
    $("catalog-list").replaceChildren();
    $("catalog-period").textContent = "";
    updateCatalogControls();
    return;
  }
  $("catalog-period").textContent = catalogPeriod.label + " · znalezione listy: " + subscriptions.size;
  const older = subscriptionRange("promotions");
  $("catalog-history-range").textContent = older.start < older.end
    ? "Starsza poczta · " + new Date(older.start).toLocaleDateString("pl-PL", {timeZone:zone}) + " – " +
      new Date(older.end - 1).toLocaleDateString("pl-PL", {timeZone:zone}) : "";
  const cards = [];
  for (const list of subscriptions.values()) {
    const item = element("article", "", "catalog-item");
    const info = element("div");
    const label = element("label", "", "catalog-name");
    const checkbox = element("input");
    checkbox.type = "checkbox";
    checkbox.dataset.subscription = list.key;
    checkbox.addEventListener("change", () => {
      if (checkbox.checked) selectedLists.add(list.key);
      else selectedLists.delete(list.key);
      updateCatalogControls();
    });
    label.append(checkbox, element("strong", list.name));
    info.append(label, element("small", [list.sender, list.listId].filter(Boolean).join(" · ")));
    const method = list.previous ? subscriptionText(list.previous.status) :
      list.preference === 2 ? "One-click do sprawdzenia" : list.preference === 1 ? "Mail wypisujący" : "Do ręcznej obsługi";
    info.append(element("small", method + " · wiadomości: " + list.ids.size + " · ostatnia: " + localeDate.format(new Date(list.latest))));
    const destination = list.threadId ? gmailMessage(list) : gmailSearch(baseQuery + " from:" + list.sender, account);
    item.append(info, link("Otwórz w Gmailu", destination));
    cards.push(item);
  }
  if (!cards.length) cards.push(element("p", "Brak znalezionych list. Zmień zakres lub rozpocznij skanowanie."));
  $("catalog-list").replaceChildren(...cards);
  updateCatalogControls();
}

async function scanSubscriptions(segment) {
  if (busy || dashboardView !== "subscriptions" || !catalogPeriod) return;
  const range = subscriptionRange(segment);
  if (range.start >= range.end) return;
  const previous = scannedSegments.get(segment);
  if (previous?.done && segment !== "current") return;
  const scan = previous && !previous.done ? previous : {cursor:"", scanned:0, done:false};
  scannedSegments.set(segment, scan);
  scanningSegment = segment;
  stopped = false;
  setBusy(true);
  const report = message => { $("catalog-progress").textContent = message; };
  report("Sprawdzam nagłówki w Gmailu…");
  try {
    do {
      const page = await fetchPage(() => rpc(run => run.scanSubscriptionPage(range.start, range.end, segment, scan.cursor)),
        scan.scanned, report);
      if (!page) break;
      for (const item of page.items) mergeSubscription(item);
      scan.scanned += page.scanned;
      scan.cursor = page.next;
      scan.done = !page.next;
      report("Sprawdzono wiadomości: " + scan.scanned + " · znaleziono list: " + subscriptions.size);
      renderCatalog();
    } while (!scan.done && !stopped);
    report((scan.done ? "Zakończono. " : "Zatrzymano. ") + "Sprawdzono wiadomości: " + scan.scanned);
  } catch (error) {
    if (/page.?token|token.*invalid/i.test(error.message || "")) {
      scan.cursor = "";
      scan.scanned = 0;
    }
    report(error.message + " Kliknij przycisk skanowania, aby spróbować ponownie.");
  } finally {
    scanningSegment = "";
    setBusy(false);
    renderCatalog();
  }
}

function catalogPreviewItems() {
  return [...selectedLists].flatMap(key => subscriptions.get(key)?.sample ?? []);
}

function saveCatalogResult(item) {
  const list = subscriptions.get(item.key);
  if (!list || !["accepted","sent","unchecked"].includes(item.result)) return;
  list.previous = {status:item.result};
  selectedLists.delete(list.key);
}

let unsubscribePlan = [];
let checkingSubscriptions = false;
let sendingUnsubscribe = false;

function subscriptionText(status) {
  return ({"one-click":"One-click", mailto:"Mail wypisujący",
    manual:"Do ręcznej obsługi", previous:"Wcześniejsze wypisanie", unchecked:"Próba bez potwierdzonego wyniku", accepted:"Żądanie przyjęte", sent:"Mail wysłany", error:"Błąd"})[status];
}

function renderUnsubscribePlan() {
  const count = method => unsubscribePlan.filter(item => item.method === method).length;
  $("unsubscribe-summary").textContent = "One-click: " + count("one-click") +
    " · maile wypisujące: " + count("mailto") + " · do ręcznego wypisania: " + count("manual") +
    (count("previous") ? " · już zlecone: " + count("previous") : "");
  const content = $("unsubscribe-list");
  content.replaceChildren();
  const sections = [
    ["Żądania automatyczne", unsubscribePlan.filter(item => item.method === "one-click" || item.method === "mailto")],
    ["Wcześniejsze próby", unsubscribePlan.filter(item => item.method === "previous")],
    ["Do ręcznego wypisania", unsubscribePlan.filter(item => item.method === "manual")]
  ];
  for (const [heading, items] of sections) {
    if (!items.length) continue;
    content.append(element("h3", heading));
    for (const item of items) {
      const row = element("article", "", "unsubscribe-row");
      const info = element("div");
      info.append(element("strong", item.name));
      const meta = [item.sender !== item.name ? item.sender : "", item.listId,
        item.destination ? "Odbiorca: " + item.destination : ""].filter(Boolean).join(" · ");
      if (meta) info.append(element("small", meta));
      const result = element("div", subscriptionText(item.result || item.method));
      if (item.method === "manual" || item.result === "error" || item.result === "unchecked") {
        result.append(link("Otwórz w Gmailu", gmailMessage(item.row)));
      }
      if (item.attemptedAt) info.append(element("small", new Date(item.attemptedAt).toLocaleString("pl-PL", {timeZone:"Europe/Warsaw"})));
      if (item.detail) info.append(element("small", item.detail));
      if (item.method === "mailto") {
        const mail = element("details");
        mail.append(element("summary", "Pokaż treść maila"), element("p", item.subject));
        if (item.body) mail.append(element("p", item.body, "unsubscribe-mail-body"));
        info.append(mail);
      }
      row.append(info,result);
      content.append(row);
    }
  }
  $("unsubscribe-commit").disabled = checkingSubscriptions || sendingUnsubscribe ||
    !unsubscribePlan.some(item => item.job && !item.result);
  $("unsubscribe-close").disabled = sendingUnsubscribe;
}

async function buildUnsubscribePlan(items, report) {
  const groups = new Map();
  const plan = [];
  for (let offset = 0; offset < items.length && !stopped; offset += 25) {
    const batch = items.slice(offset, offset + 25);
    let result;
    try {
      result = await fetchPage(() => rpc(run => run.unsubscribeCandidates(batch.map(row => row.id))), offset, report);
    } catch (error) {
      result = {candidates:batch.map(row => ({id:row.id,error:error.message}))};
    }
    if (!result || stopped) return;
    const candidates = new Map(result.candidates.map(item => [item.id,item]));
    for (const row of batch) {
      const candidate = candidates.get(row.id) || {};
      if (candidate.sender && candidate.sender !== row.email) continue;
      const key = candidate.key || "manual:" + row.email;
      const options = groups.get(key) || [];
      options.push({...candidate,row,name:candidate.name || row.name,sender:candidate.sender || row.email});
      options.sort((a,b) => (b.preference || 0) - (a.preference || 0) || b.row.date - a.row.date);
      groups.set(key, options.slice(0, 3));
    }
    report("Sprawdzono wiadomości: " + Math.min(offset + 25, items.length) + " / " + items.length);
  }
  const representatives = [...groups.values()].map(([item, ...alternatives]) => ({...item, alternatives}));
  const withoutId = new Map();
  for (const item of representatives) {
    if (!item.listId && item.preference) withoutId.set(item.sender, (withoutId.get(item.sender) || 0) + 1);
  }
  for (const [index,item] of representatives.entries()) {
    if (stopped) return;
    let prepared = {method:"manual"};
    let detail = item.error || "";
    report("Sprawdzam listę " + (index + 1) + " / " + representatives.length);
    if (item.previous) {
      prepared = {...item.previous, result:item.previous.status};
      detail = item.previous.detail;
    } else if (!item.listId && item.preference && withoutId.get(item.sender) > 1) {
      detail = "Nadawca używa różnych adresów wypisania i nie podaje identyfikatora listy.";
    } else if (item.token && item.preference) {
      for (const candidate of [item, ...item.alternatives]) {
        if (!candidate.token || !candidate.preference || stopped) continue;
        if (prepared.method === "mailto" && candidate.preference < 2) break;
        try {
          const checked = await fetchPage(() => rpc(run => run.prepareUnsubscribe(candidate.token)), index, report);
          if (checked?.method === "previous") {
            prepared = {...checked, result:checked.status};
            detail = checked.detail;
            break;
          }
          if (checked?.method === "one-click") {
            prepared = checked;
            detail = "";
            break;
          }
          if (checked?.method === "mailto" && prepared.method === "manual") {
            prepared = checked;
            detail = "";
          }
        } catch (error) {
          if (prepared.method === "manual") detail = error.message;
        }
      }
    }
    if (!stopped) {
      plan.push({...item,...prepared,detail});
    }
  }
  return plan;
}

async function previewSubscriptions() {
  if (busy || dashboardView !== "subscriptions" || checkingSubscriptions || sendingUnsubscribe) return;
  const items = catalogPreviewItems();
  if (!items.length) return;
  unsubscribePlan = [];
  checkingSubscriptions = true;
  setBusy(true);
  stopped = false;
  $("unsubscribe-dialog").showModal();
  $("unsubscribe-progress").textContent = "Sprawdzam nagłówki zaznaczonych wiadomości…";
  renderUnsubscribePlan();
  try {
    const report = text => { $("unsubscribe-progress").textContent = text; };
    unsubscribePlan = await buildUnsubscribePlan(items, report) || [];
    unsubscribePlan.forEach(saveCatalogResult);
    if (!stopped) $("unsubscribe-progress").textContent = "";
  } finally {
    checkingSubscriptions = false;
    setBusy(false);
    renderCatalog();
    renderUnsubscribePlan();
  }
}

async function sendUnsubscribe(item, report) {
  let result = await rpc(run => run.executeUnsubscribe(item.job));
  // The server returns a wait only before consuming the job.
  while (result.wait) {
    await waitForBudget(result.wait, "Przerwa dla Gmaila", false, report);
    result = await rpc(run => run.executeUnsubscribe(item.job));
  }
  item.result = result.status;
  item.detail = result.detail || "";
  if (result.duplicate) item.method = "previous";
  item.attemptedAt = result.attemptedAt;
}

async function applySubscriptions() {
  if (busy || checkingSubscriptions || sendingUnsubscribe) return;
  const jobs = unsubscribePlan.filter(item => item.job && !item.result);
  if (!jobs.length) return;
  sendingUnsubscribe = true;
  setBusy(true);
  renderUnsubscribePlan();
  try {
    for (const [index,item] of jobs.entries()) {
      const report = text => { $("unsubscribe-progress").textContent = text; };
      report("Wysyłam żądania: " + index + " / " + jobs.length);
      try {
        await sendUnsubscribe(item, report);
      } catch (error) {
        item.result = "error";
        item.detail = error.message || "Brak potwierdzenia wykonania.";
      }
      saveCatalogResult(item);
      renderUnsubscribePlan();
    }
    const count = status => jobs.filter(item => item.method !== "previous" && item.result === status).length;
    $("unsubscribe-progress").textContent = "Przyjęte żądania: " + count("accepted") +
      " · wysłane maile: " + count("sent") + " · błędy: " + count("error");
  } finally {
    sendingUnsubscribe = false;
    setBusy(false);
    renderCatalog();
    renderUnsubscribePlan();
  }
}

async function previewSender(sender, items) {
  if (!items.length) {
    setOperation("Brak wiadomości od tego nadawcy.", {finished:true});
    return;
  }
  const lists = items.filter(row => row.newsletter);
  const report = text => setOperation(text, {cancel:true});
  const plan = await buildUnsubscribePlan(lists, report);
  if (stopped || stale || !plan) {
    setOperation("Przerwano pobieranie. Nic nie usunięto.", {finished:true});
    return;
  }
  // Another action may have opened a preview while Gmail was responding.
  const dialog = $("confirm");
  if (dialog.open) await new Promise(resolve => dialog.addEventListener("close", resolve, {once:true}));
  if (stopped || stale) return;
  setOperation("");
  showConfirmation("trash", items, {email:sender.email, plan, hasLists:lists.length > 0});
}

function showSenderPlans(full) {
  const plans = $("sender-plans");
  plans.replaceChildren();
  $("sender-unsubscribe").hidden = !full?.hasLists;
  const checkbox = $("also-unsubscribe");
  checkbox.checked = Boolean(full?.plan.some(item => item.job));
  checkbox.disabled = !checkbox.checked;
  if (!full?.hasLists) return;
  for (const item of full.plan) {
    const destination = item.method === "mailto" ? "E-mail do " + item.destination :
      item.job ? "HTTPS · " + item.destination : subscriptionText(item.method);
    plans.append(element("p", item.name + " · " + destination));
    if (item.method === "mailto") {
      const details = element("details");
      details.append(element("summary", "Pokaż treść maila"), element("p", item.subject + "\\n" + item.body));
      plans.append(details);
    }
  }
  if (checkbox.disabled) plans.append(element("p", "Brak nowych list do automatycznego wypisania."));
  else plans.append(element("p", "Jeśli wypisanie się nie uda, wiadomości i tak trafią do Kosza."));
}

async function unsubscribeBeforeTrash(plan) {
  let sent = 0;
  let errors = 0;
  for (const item of plan) {
    if (!item.job || stale) continue;
    try {
      setOperation("Wypisuję z listy · " + item.name);
      await sendUnsubscribe(item, setOperation);
    } catch (error) {
      item.result = "error";
    }
    saveCatalogResult(item);
    if (item.result === "accepted" || item.result === "sent") sent++;
    else errors++;
  }
  if (errors) status("Nie udało się potwierdzić wypisania z części list. Sprawdź subskrypcje w Gmailu.", true);
  return " · wysłano próśb o wypisanie: " + sent + (errors ? " · nie potwierdzono: " + errors : "");
}

function confirmState() {
  $("commit").disabled = busy || stale || !pending ||
    (pending.protectedCount > 0 && $("protected-confirm").value !== pending.requiredWord);
}

function confirmationList(items) {
  const senders = new Map();
  for (const row of items) {
    if (!senders.has(row.email)) senders.set(row.email, []);
    senders.get(row.email).push(row);
  }
  const groups = [];
  for (const messages of senders.values()) {
    const sender = element("details", "", "confirm-sender");
    const protectedCount = messages.filter(row => classify(row)[1] === "protected").length;
    sender.append(element("summary", messages[0].name + " (" + messages[0].email + ") · " +
      messages.length + (protectedCount ? " · chronione: " + protectedCount : "")));
    const load = () => {
      if (!sender.open || sender.childElementCount > 1) return;
      const list = element("ul");
      for (const row of messages) {
        const protectedMessage = classify(row)[1] === "protected";
        const date = row.date ? " · " + new Date(row.date).toLocaleDateString("pl-PL", {timeZone:zone}) : "";
        list.append(element("li", row.subject + date,
          protectedMessage ? "protected-item" : ""));
      }
      sender.append(list);
    };
    sender.addEventListener("toggle", load);
    if (senders.size === 1) {
      sender.open = true;
      load();
    }
    groups.push(sender);
  }
  $("confirm-list").replaceChildren(...groups);
  return senders.size;
}

function propose(action, group, sender) {
  if (busy || !activePeriod || stale || group?.kind === "protected") return;
  const source = group ? group.items : viewRows();
  const chosen = source.filter(row => selected.has(row.id));
  const candidates = group && !chosen.length ? source : chosen;
  const items = candidates.filter(row => action === "trash" || !row.triage);
  if (!items.length || items.some(locked)) return;
  showConfirmation(action, items, null, group ? {group:group.name, sender:sender.email} : null);
  if (items.length < candidates.length) {
    $("confirm-effect").textContent += " Już w Triage: " + (candidates.length - items.length) + ".";
  }
}

function showConfirmation(action, items, full, singleGroup = null) {
  showSenderPlans(full);
  const protectedCount = items.filter(row => classify(row)[1] === "protected").length;
  const requiredWord = action === "trash" ? "delete" : "triage";
  pending = {action, items, protectedCount, requiredWord, singleGroup, full};
  const name = action === "trash" ? "Przenieś do kosza" : "Przenieś do Triage";
  $("confirm-title").textContent = full ? "Usuń wszystko od " + full.email : name;
  const count = confirmationList(items);
  $("confirm-summary").textContent = "Wiadomości: " + items.length + " · Nadawcy: " + count +
    " · Szacunkowy rozmiar: " + formatSize(items.reduce((sum, row) => sum + row.bytes, 0));
  $("confirm-effect").textContent = action === "trash"
    ? "Wiadomości trafią do Kosza w Gmailu."
    : "Wiadomości dostaną etykietę Triage i znikną z Odebranych.";
  if (full) $("confirm-effect").textContent = "Cała historia trafi do Kosza, w tym Triage i chronione wiadomości. Daty i filtry nie ograniczają tej akcji.";
  $("protected-warning").hidden = !protectedCount;
  $("protected-count").textContent = String(protectedCount);
  $("protected-word").textContent = requiredWord;
  $("protected-confirm").value = "";
  $("commit").className = action === "trash" ? "danger" : "";
  $("commit").textContent = name;
  confirmState();
  $("confirm").showModal();
  if (protectedCount) $("protected-confirm").focus();
}

function apply() {
  if (busy || stale || !pending) return;
  const {items, protectedCount, requiredWord, full} = pending;
  const phrase = $("protected-confirm").value;
  if (protectedCount && phrase !== requiredWord) return;
  const task = pending;
  // Do not move focus back to this sender if the user has continued browsing.
  task.interaction = interaction;
  const plan = full && $("also-unsubscribe").checked ? full.plan : [];
  pending = null;
  $("confirm").close();
  queueMail({items, senders:new Set(items.map(row => row.email)),
    run:() => applySelection(task, phrase, plan)});
}

let interaction = 0;
for (const event of ["pointerdown", "keydown", "wheel", "touchmove"]) {
  window.addEventListener(event, () => { interaction++; }, {passive:true});
}

async function applySelection({action, items, singleGroup, interaction:started}, phrase, plan) {
  const before = senderPanels();
  const previousOrder = before.map(node => node.dataset.sender);
  const anchor = singleGroup ? before.find(node => node.dataset.sender === singleGroup.sender) :
    before.find(node => node.getBoundingClientRect().bottom > 0);
  const top = anchor?.firstElementChild?.getBoundingClientRect().top ?? 8;
  let unsubscribeResult = "";
  let changedCount = 0;
  let skipped = 0;
  let evictedCount = 0;
  let failed = "";
  const verb = action === "trash" ? "Przenoszę do kosza" : "Przenoszę do Triage";
  const progress = message => setOperation(message + " · " + (changedCount + skipped) + " / " + items.length);
  progress(verb);
  try {
    if (plan.length) unsubscribeResult = await unsubscribeBeforeTrash(plan);
    for (let offset = 0; offset < items.length; offset += 40) {
      if (stale) throw new Error("Widok poczty jest nieaktualny.");
      const batch = items.slice(offset, offset + 40);
      const entries = batch.map(row => {
        const [group, kind] = classify(row);
        return {id:row.id, sender:row.email, group, allowProtected:kind === "protected"};
      });
      const sendBatch = () => rpc(run => run.changeSelection(action, entries, phrase));
      let result = await sendBatch();
      // A wait response precedes mutations. Failed writes are never replayed automatically.
      while (result.wait) {
        await waitForBudget(result.wait, "Przerwa dla Gmaila", false, progress);
        if (stale) throw new Error("Widok poczty jest nieaktualny.");
        result = await sendBatch();
      }
      changedCount += result.changed.length;
      skipped += result.skipped;
      const removed = new Set([...result.changed, ...(result.unavailable ?? []), ...(result.alreadyTriaged ?? [])]);
      if (removed.size) {
        const moved = action === "triage" ? new Set([...result.changed, ...(result.alreadyTriaged ?? [])]) : new Set();
        for (const id of removed) {
          triageRows.delete(id);
          attachmentRows.delete(id);
          attachmentIds.delete(id);
          selected.delete(id);
        }
        for (const row of batch) {
          if (moved.has(row.id)) triageRows.set(row.id, {...row, triage:true});
        }
        rows = rows.filter(row => !removed.has(row.id));
        updateSenderHistory([], removed);
        evictedCount += removed.size;
        // Render before waiting on IndexedDB or the next Gmail batch.
        const viewport = captureSenderPosition();
        render();
        restoreSenderPosition(viewport);
        progress(verb);
        await withCacheLock(async () => {
          await loadCache();
          if (saved.paused) resetView();
          else await commitCache(saved, [], removed);
        });
      } else progress(verb);
      if (result.failed) throw new Error(result.failed);
    }
  } catch (error) {
    stale = true;
    failed = error.message;
  }
  const target = !failed && evictedCount && singleGroup && !pending && !selected.size && mailQueue.length === 1 &&
    interaction === started ? continueReview(previousOrder, singleGroup.sender, singleGroup.group, top) : null;
  const viewport = captureSenderPosition();
  render();
  if (target) focusSender(target);
  else restoreSenderPosition(viewport);
  const resultLabel = action === "trash" ? "Do kosza: " : "Do Triage: ";
  setOperation(resultLabel + changedCount + " z " + items.length +
    (skipped ? " · pominięto: " + skipped : "") +
    unsubscribeResult + (failed ? " · Przerwano. Odśwież przed ponowieniem. " + failed +
      (mailQueue.length > 1 ? " Anulowano pozostałe zadania." : "") : ""), {finished:true, error:Boolean(failed)});
}

function captureSenderPosition() {
  const panels = senderPanels();
  const index = panels.findIndex(node => node.getBoundingClientRect().bottom > 0);
  return index < 0 ? [] : panels.slice(index).map(panel => ({
    email:panel.dataset.sender, top:panel.firstElementChild.getBoundingClientRect().top
  }));
}

function restoreSenderPosition(positions) {
  const panels = new Map(senderPanels().map(panel => [panel.dataset.sender, panel]));
  const anchor = positions.find(position => panels.has(position.email));
  if (!anchor) return;
  const top = panels.get(anchor.email).firstElementChild.getBoundingClientRect().top;
  window.scrollBy(0, top - anchor.top);
}

$("date-from").value = customDates.from;
$("date-to").value = customDates.to;
$("period").addEventListener("change", () => {
  const custom = $("period").value === "custom";
  $("custom-dates").hidden = !custom;
  $("date-from").disabled = !custom;
  $("date-to").disabled = !custom;
  if (custom) $("date-from").focus();
  else refresh();
});
$("period-form").addEventListener("submit", (event) => {
  event.preventDefault();
  if (busy || $("period").value !== "custom") return;
  const dates = { from: $("date-from").value, to: $("date-to").value };
  try {
    mailPeriod(dates.from, dates.to);
    customDates = dates;
    status("");
    refresh();
  } catch (error) {
    status(error.message, true);
  }
});
$("refresh").addEventListener("click", () => refresh(true));
const singleThread = $("single-thread");
const singleThreadKey = "porzadek-gmail:single-thread";
try {
  singleThread.checked = localStorage.getItem(singleThreadKey) === "true";
} catch {}
singleThread.addEventListener("change", () => {
  try {
    localStorage.setItem(singleThreadKey, String(singleThread.checked));
  } catch {}
  if (singleThread.checked) {
    const visibleOpen = new Set(senderPanels().filter(node => node.open).map(node => node.dataset.sender));
    const lastOpened = [...openSenders].reverse().find(email => visibleOpen.has(email));
    constrainOpenSenders(lastOpened);
  }
});
$("clear-cache").addEventListener("click", clearLocalData);
$("show-changes").addEventListener("click", showChanges);
$("commit").addEventListener("click", apply);
$("protected-confirm").addEventListener("input", confirmState);
$("view-mail").addEventListener("click", () => showDashboardView("mail"));
$("view-subscriptions").addEventListener("click", () => showDashboardView("subscriptions"));
$("scan-current").addEventListener("click", () => scanSubscriptions("current"));
$("scan-promotions").addEventListener("click", () => scanSubscriptions("promotions"));
$("scan-other").addEventListener("click", () => scanSubscriptions("other"));
$("catalog-stop").addEventListener("click", () => { stopped = true; $("catalog-progress").textContent = "Kończę bieżącą partię…"; });
$("catalog-unsubscribe").addEventListener("click", previewSubscriptions);
$("catalog-clear-selection").addEventListener("click", () => { selectedLists.clear(); updateCatalogControls(); });
$("unsubscribe-commit").addEventListener("click", applySubscriptions);
$("unsubscribe-close").addEventListener("click", () => {
  if (!sendingUnsubscribe) {
    if (checkingSubscriptions) stopped = true;
    $("unsubscribe-dialog").close();
  }
});
$("unsubscribe-dialog").addEventListener("cancel", event => {
  if (sendingUnsubscribe) event.preventDefault();
  else if (checkingSubscriptions) stopped = true;
});
$("bulk-trash").addEventListener("click", () => propose("trash"));
$("bulk-triage").addEventListener("click", () => propose("triage"));
$("clear-selection").addEventListener("click", () => { selected.clear(); updateSelection(); });
$("operation-cancel").addEventListener("click", () => { stopped = true; setOperation("Kończę bieżącą partię…"); });
$("operation-dismiss").addEventListener("click", () => setOperation(""));
$("confirm").addEventListener("close", () => { if (!$("confirm").open) pending = null; });
for (const id of ["filter", "sort"]) $(id).addEventListener(id === "filter" ? "input" : "change", render);
$("category").addEventListener("change", () => {
  render();
  if ($("attachment-size").value) searchAttachments();
  else if ($("category").value === "triage") loadTriage();
});
$("attachment-size").addEventListener("change", () => {
  if ($("attachment-size").value) {
    $("sort").value = "message-size";
    searchAttachments();
  } else {
    attachmentIds.clear();
    attachmentRows.clear();
    trimSelection();
    render();
    if ($("category").value === "triage") loadTriage();
  }
});
for (const close of document.querySelectorAll("[data-close]")) close.addEventListener("click", () => $(close.dataset.close).close());

$("stop").addEventListener("click", () => {
  stopped = true;
  status("Kończę bieżącą partię…");
});
refreshLabel();
render();
refresh();
</script>
</body>
</html>
`.replace("__INITIAL_MAILBOX_JSON__", () => mailbox);
}
