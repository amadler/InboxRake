const { test, expect } = require('@playwright/test');
const { mailbox, message } = require('../gas.cjs');

test('SYN-05 @smoke Pusta ostatnia strona Gmaila nie blokuje akcji po starcie', async ({ page }) => {
  const { app, users, writes } = mailbox([message('a')]);
  const pages = [];
  users.Messages.list = (_, options) => {
    pages.push(options.pageToken);
    if (options.pageToken === 'last') return null;
    return { messages: [{ id: 'a' }], nextPageToken: 'last' };
  };
  await openDashboard(page, app);
  expect(pages).toEqual([undefined, 'last']);
  await expect(page.locator('#status')).toBeHidden();
  await page.getByText('anna@example.org', { exact: true }).click();
  for (const name of ['Do kosza', 'Do Triage', 'Pobierz całą historię nadawcy']) {
    await expect(page.getByRole('button', { name, exact: true })).toBeEnabled();
  }
  expect(writes).toEqual([]);
});

test('SYN-06 Błąd Gmaila przy starcie wyjaśnia blokadę i pozwala ponowić odczyt', async ({ page }) => {
  const { app, users, writes } = mailbox([message('a')]);
  await openDashboard(page, app);
  const history = users.History.list;
  users.History.list = () => { throw new Error('Błąd odczytu historii'); };
  await page.reload();
  const status = page.locator('#status');
  await expect(status).toContainText('Błąd odczytu historii');
  await expect(status).toContainText('Odśwież');
  await page.getByText('anna@example.org', { exact: true }).click();
  const trash = page.getByRole('button', { name: 'Do kosza', exact: true });
  await expect(trash).toBeDisabled();
  users.History.list = history;
  await page.getByRole('button', { name: 'Odśwież' }).click();
  await expect(trash).toBeEnabled();
  await expect(status).toBeHidden();
  expect(writes).toEqual([]);
});

async function openDashboard(page, app) {
  const url = 'https://inboxrake.test/';
  app.HtmlService = {
    createHtmlOutput: html => ({
      html,
      setTitle(title) { this.title = title; return this; },
      addMetaTag() { return this; },
    }),
  };
  const { html, title } = app.doGet();
  expect(title).toBe('Porządek w mailach');
  await page.route('**/*', route => route.request().url() === url
    ? route.fulfill({ contentType: 'text/html', body: html })
    : route.abort());
  // Run the real server handlers. Only replace the Google transport.
  await page.exposeFunction('invokeGas', (method, args) => {
    if (!['mailboxInfo', 'readPage', 'readTriagePage', 'changeHistory', 'readChanged',
      'changeSelection', 'readSenderPage', 'listAttachmentIds', 'scanSubscriptionPage',
      'unsubscribeCandidates', 'prepareUnsubscribe', 'executeUnsubscribe'].includes(method)) {
      throw new Error('Unexpected RPC: ' + method);
    }
    return structuredClone(app[method](...args));
  });
  await page.addInitScript(() => {
    window.google = { script: { run: {
      withSuccessHandler(success) {
        return {
          withFailureHandler(failure) {
            return new Proxy({}, {
              get: (_, method) => (...args) => window.invokeGas(method, args).then(success, failure),
            });
          },
        };
      },
    } } };
  });
  await page.goto(url);
  await expect(page.getByRole('button', { name: 'Odśwież' })).toBeEnabled();
}

test('OCH-04 @smoke Faktura znika po właściwym potwierdzeniu i nie wraca po przeładowaniu', async ({ page }) => {
  const { app, writes, users } = mailbox([message('a', { subject: 'Faktura' })]);
  await openDashboard(page, app);
  await page.getByText('anna@example.org', { exact: true }).click();
  await page.getByLabel('Zaznacz grupę').check();
  await page.getByRole('button', { name: 'Do kosza' }).click();
  const dialog = page.getByRole('dialog');
  const confirm = dialog.getByRole('button', { name: 'Przenieś do kosza' });
  const input = dialog.getByRole('textbox');
  await expect(confirm).toBeDisabled();
  await input.fill('triage');
  await expect(confirm).toBeDisabled();
  expect(writes).toEqual([]);
  await input.fill('delete');
  await confirm.click();
  await expect(page.getByText('Do kosza: 1 z 1')).toBeVisible();
  expect(writes).toEqual([{ action: 'trash', user: 'me', id: 'a' }]);
  // No full fetch is needed if the deletion was committed to IndexedDB.
  users.Messages.list = () => { throw new Error('Unexpected full fetch'); };
  await page.reload();
  await expect(page.getByRole('button', { name: 'Odśwież' })).toBeEnabled();
  await expect(page.getByText('Brak wiadomości w tym widoku.')).toBeVisible();
  await expect(page.locator('#status')).toBeHidden();
});

test('AKC-04 @smoke Po częściowym błędzie widzę pozostałą pocztę i muszę odświeżyć widok', async ({ page }) => {
  const { app, users, writes } = mailbox([message('a'), message('b')]);
  const trash = users.Messages.trash;
  users.Messages.trash = (user, id) => {
    if (writes.length) throw new Error('Limit Gmail');
    trash(user, id);
  };
  await openDashboard(page, app);
  await page.getByText('anna@example.org', { exact: true }).click();
  await page.getByRole('button', { name: 'Do kosza' }).click();
  await page.getByRole('button', { name: 'Przenieś do kosza' }).click();
  await expect(page.getByText(/Do kosza: 1 z 2.*Przerwano.*Limit Gmail/)).toBeVisible();
  await expect(page.getByText('Pokaż wiadomości (1)')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Do kosza', exact: true })).toBeDisabled();
  expect(writes).toHaveLength(1);
});

test('SYN-03 @smoke Dopiero „Pokaż zmiany” aktualizuje przeglądaną listę', async ({ page }) => {
  const { app, mail, users } = mailbox([message('a')]);
  await openDashboard(page, app);
  const old = page.getByText('anna@example.org', { exact: true });
  const added = page.getByText('bob@example.org', { exact: true });
  await expect(old).toBeVisible();
  mail.delete('a');
  mail.set('b', message('b', { from: 'Bob <bob@example.org>' }));
  users.History.list = () => ({
    historyId: '101',
    history: [{ messagesDeleted: [{ message: { id: 'a' } }], messagesAdded: [{ message: { id: 'b' } }] }],
  });
  await page.getByRole('button', { name: 'Odśwież' }).click();
  const show = page.getByRole('button', { name: 'Pokaż zmiany' });
  await expect(show).toBeEnabled();
  await expect(old).toBeVisible();
  await expect(added).toBeHidden();
  await show.click();
  await expect(old).toBeHidden();
  await expect(added).toBeVisible();
});

test('OCH-01 Panel i serwer stosują te same priorytety ochrony i klasyfikacji', async ({ page }) => {
  const { app } = mailbox();
  await openDashboard(page, app);
  const cases = [
    [{ starred: true, triage: true }, 'protected'],
    [{ subject: 'Potwierdzenie płatności', newsletter: true }, 'protected'],
    [{ subject: 'Password reset', promotions: true }, 'protected'],
    [{ subject: 'Build failed', email: 'ci@render.com', triage: true }, 'triage'],
    [{ subject: 'Deployment failed', email: 'ci@build.cloudflare.com' }, 'candidate'],
    [{ subject: 'Build failed', email: 'ci@other.example.org' }, 'review'],
    [{ newsletter: true, promotions: true }, 'review'],
  ];
  for (const [row, kind] of cases) {
    const server = [...app.classify_(row)];
    expect(server[1]).toBe(kind);
    expect(await page.evaluate(item => classify(item), row)).toEqual(server);
  }
});

test('POC-04 Zakres dat obejmuje pełną dobę także przy zmianie czasu w Warszawie', async ({ page }) => {
  await openDashboard(page, mailbox().app);
  for (const [date, start, hours] of [
    ['2025-03-30', '2025-03-29T23:00:00Z', 23],
    ['2025-10-26', '2025-10-25T22:00:00Z', 25],
  ]) {
    const period = await page.evaluate(value => mailPeriod(value, value), date);
    expect(period.start).toBe(Date.parse(start));
    expect(period.end - period.start).toBe(hours * 3600000);
  }
});

test('TRI-02 @smoke Anulowanie zachowuje pocztę, zatwierdzenie przenosi ją do Triage', async ({ page }) => {
  const { app, writes, labels } = mailbox([message('a')]);
  await openDashboard(page, app);
  const sender = page.getByText('anna@example.org', { exact: true });
  await sender.click();
  const move = page.getByRole('button', { name: 'Do Triage', exact: true });
  await move.click();
  await page.getByRole('button', { name: 'Anuluj' }).click();
  await expect(page.getByRole('dialog')).toBeHidden();
  expect(writes).toEqual([]);
  expect(labels).toEqual([]);
  await move.click();
  await page.getByRole('button', { name: 'Przenieś do Triage' }).click();
  await expect(page.getByText('Do Triage: 1 z 1')).toBeVisible();
  await expect(sender).toBeHidden();
  await page.getByLabel('Typ wiadomości').selectOption({ label: 'Triage' });
  await expect(page.getByText('Wczytano Triage: 1')).toBeVisible();
  await expect(sender).toBeVisible();
  expect(writes).toHaveLength(1);
  expect(writes[0].action).toBe('batchModify');
});

test('POC-05 @smoke Własny okres, filtr, historia nadawcy i przejście do wątku Gmail', async ({ page }) => {
  const { app } = mailbox([
    message('a', { date: Date.parse('2022-05-01T10:00Z'), subject: 'Spacer' }),
    message('b', { date: Date.parse('2022-05-02T10:00Z') }),
    message('c', { date: Date.parse('2022-05-01T11:00Z'), from: 'Bob <bob@example.org>' }),
  ]);
  await openDashboard(page, app);
  await page.getByLabel('Okres', { exact: true }).selectOption('custom');
  await page.getByLabel('Od', { exact: true }).fill('2022-05-01');
  await page.getByLabel('Do', { exact: true }).fill('2022-05-01');
  await page.getByRole('button', { name: 'Pokaż', exact: true }).click();
  const search = page.getByRole('searchbox');
  await expect(page.getByText('bob@example.org')).toBeVisible();
  await search.fill('spacer');
  await expect(page.getByText('bob@example.org')).toBeHidden();
  await search.fill('anna@example.org');
  await page.getByText('anna@example.org').click();
  await page.getByText('Pokaż wiadomości (1)').click();
  await expect(page.getByRole('link', { name: 'Spacer' })).toHaveAttribute('href',
    'https://mail.google.com/mail/?authuser=user%40example.org#all/thread-a');
  await page.getByRole('button', { name: 'Pobierz całą historię nadawcy' }).click();
  await expect(page.getByText('Pokaż wiadomości (2)')).toBeVisible();
  await page.getByRole('button', { name: 'Tylko wybrany okres' }).click();
  await expect(page.getByText('Pokaż wiadomości (1)')).toBeVisible();
});

test('POC-06 @smoke Filtr załączników ogranicza listę, wyłączenie przywraca nadawców', async ({ page }) => {
  const { app, users } = mailbox([message('a'), message('b', { from: 'Bob <bob@example.org>' })]);
  const list = users.Messages.list;
  users.Messages.list = (user, options) => options.q.includes('has:attachment larger:5M')
    ? { messages: [{ id: 'b' }] } : list();
  await openDashboard(page, app);
  const filter = page.getByLabel('Wiadomości z dużymi załącznikami');
  await filter.selectOption('5');
  await expect(page.getByText('Znaleziono dużych wiadomości z załącznikami: 1')).toBeVisible();
  await expect(page.getByText('anna@example.org')).toBeHidden();
  await expect(page.getByText('bob@example.org')).toBeVisible();
  await expect(page.getByLabel('Sortuj nadawców')).toHaveValue('message-size');
  await filter.selectOption('');
  await expect(page.getByText('anna@example.org')).toBeVisible();
});

test('SYN-04 @smoke Czyszczenie lokalnej kopii wstrzymuje pobieranie bez zmian w Gmailu', async ({ page }) => {
  const { app, writes } = mailbox([message('a')]);
  await openDashboard(page, app);
  page.once('dialog', dialog => dialog.accept());
  await page.getByRole('button', { name: 'Wyczyść lokalne dane' }).click();
  await expect(page.getByText('Wyczyszczono lokalne dane panelu.')).toBeVisible();
  await page.reload();
  await expect(page.getByText('Wyczyszczono lokalne dane panelu.')).toBeVisible();
  await expect(page.getByText('anna@example.org')).toBeHidden();
  await page.getByRole('button', { name: 'Pobierz dane' }).click();
  await expect(page.getByText('anna@example.org')).toBeVisible();
  expect(writes).toEqual([]);
});

test('AKC-06 @smoke Zwykła grupa trafia do Kosza w partiach 40 i 1', async ({ page }) => {
  const items = Array.from({ length: 41 }, (_, i) => message(i.toString(16)));
  const { app, users, writes } = mailbox(items);
  users.Messages.list = (_, options) => options.pageToken === 'next'
    ? { messages: items.slice(25) } : { messages: items.slice(0, 25), nextPageToken: 'next' };
  const batches = [];
  const change = app.changeSelection;
  app.changeSelection = (action, entries, phrase) => {
    batches.push(entries.length);
    return change(action, entries, phrase);
  };
  await openDashboard(page, app);
  await page.getByText('anna@example.org').click();
  await page.getByRole('button', { name: 'Do kosza' }).click();
  await expect(page.getByRole('dialog').getByRole('textbox')).toBeHidden();
  expect(writes).toEqual([]);
  await page.getByRole('button', { name: 'Przenieś do kosza' }).click();
  await expect(page.getByText('Do kosza: 41 z 41')).toBeVisible();
  expect(batches).toEqual([40, 1]);
  expect(writes.map(item => item.id).sort()).toEqual(items.map(item => item.id).sort());
});

test('SUB-07 @smoke Katalog łączy wydania i wysyła jeden e-mail po potwierdzeniu', async ({ page }) => {
  const headers = { 'List-Id': 'Biuletyn <news.example.org>', 'List-Unsubscribe': '<mailto:stop@example.org>' };
  const { app, writes } = mailbox([message('a', { headers }), message('b', { headers })]);
  await openDashboard(page, app);
  await page.getByRole('button', { name: 'Subskrypcje' }).click();
  await expect(page.getByText(/Mail wypisujący · wiadomości: 2/)).toBeVisible();
  await page.getByLabel('Biuletyn').check();
  await page.getByRole('button', { name: 'Wypisz zbiorczo' }).click();
  await expect(page.getByText(/Odbiorca: stop@example.org/)).toBeVisible();
  expect(writes).toEqual([]);
  const confirm = page.getByRole('button', { name: 'Potwierdź wypisanie' });
  await confirm.click();
  await expect(page.getByText(/wysłane maile: 1 · błędy: 0/)).toBeVisible();
  await expect(confirm).toBeDisabled();
  expect(writes.map(item => item.action)).toEqual(['send']);
});

test('SUB-09 @smoke Starsze promocje i pozostała poczta uzupełniają katalog o listy ręczne', async ({ page }) => {
  const date = Date.now() - 90 * 86400000;
  const items = ['Oferty', 'Klub'].map((name, i) => message(String(i), {
    date, headers: { 'List-Id': name + ' <list' + i + '.example.org>' },
  }));
  const { app, users, writes } = mailbox(items);
  users.Messages.list = (_, { q }) => ({
    messages: q.includes(' -category:promotions') ? [items[1]] :
      q.includes(' category:promotions') ? [items[0]] : [],
  });
  await openDashboard(page, app);
  await page.getByRole('button', { name: 'Subskrypcje' }).click();
  await page.getByRole('button', { name: 'Szukaj starszych promocji' }).click();
  await expect(page.getByLabel('Oferty')).toBeDisabled();
  await page.getByRole('button', { name: 'Przeszukaj też pozostałą pocztę' }).click();
  await expect(page.getByLabel('Klub')).toBeDisabled();
  await expect(page.getByRole('link', { name: 'Otwórz w Gmailu' })).toHaveCount(2);
  expect(writes).toEqual([]);
});

test('AKC-07 @smoke Wybór pojedynczej wiadomości do Triage pozostawia resztę grupy', async ({ page }) => {
  const { app, writes } = mailbox([message('a'), message('b', { subject: 'Spacer' })]);
  await openDashboard(page, app);
  await page.getByText('anna@example.org').click();
  await page.getByText('Pokaż wiadomości (2)').click();
  await page.getByLabel('Zaznacz: Spacer').check();
  await page.getByRole('button', { name: 'Triage', exact: true }).click();
  await expect(page.getByText(/Wiadomości: 1 · Nadawcy: 1/)).toBeVisible();
  await page.getByRole('button', { name: 'Przenieś do Triage' }).click();
  await expect(page.getByText('Do Triage: 1 z 1')).toBeVisible();
  await expect(page.getByRole('link', { name: 'Spotkanie' })).toBeVisible();
  expect(writes.map(item => item.ids)).toEqual([['b']]);
});

test('POC-07 @smoke Sortowanie, widok kandydatów i jeden otwarty nadawca', async ({ page }) => {
  const { app } = mailbox([
    message('a'), message('b', { from: 'Zespół <ci@render.com>', subject: 'Build failed' }),
  ]);
  await openDashboard(page, app);
  await page.getByLabel('Sortuj nadawców').selectOption('alpha');
  await expect(page.locator('.sender-name strong')).toHaveText(['Anna', 'Zespół']);
  await page.getByLabel('Jeden otwarty wątek').check();
  await page.getByText('anna@example.org').click();
  const ordinary = page.getByRole('heading', { name: 'Pozostałe' });
  await expect(ordinary).toBeVisible();
  await page.getByText('ci@render.com').click();
  await expect(ordinary).toBeHidden();
  await page.getByLabel('Typ wiadomości').selectOption('candidate');
  await expect(page.getByText('anna@example.org')).toBeHidden();
  await expect(page.getByRole('heading', { name: 'Nieudane buildy lub wdrożenia' })).toBeVisible();
});

test('AKC-08 @smoke Filtr ukrywa zaznaczenie, ale podgląd zbiorczy nadal je uwzględnia', async ({ page }) => {
  const { app, writes } = mailbox([message('a'), message('b', { from: 'Bob <bob@example.org>' })]);
  await openDashboard(page, app);
  const anna = page.getByText('anna@example.org', { exact: true });
  await anna.click();
  await page.getByRole('checkbox', { name: 'Zaznacz grupę' }).check();
  await page.getByRole('searchbox').fill('Bob');
  await expect(anna).toBeHidden();
  await page.getByRole('complementary').getByRole('button', { name: 'Do kosza' }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByText(/Anna \(anna@example.org\)/)).toBeVisible();
  await dialog.getByRole('button', { name: 'Anuluj' }).click();
  expect(writes).toEqual([]);
});
