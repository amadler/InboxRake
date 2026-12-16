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
  const html = app.page_('user@example.org');
  await page.route('**/*', route => route.request().url() === url
    ? route.fulfill({ contentType: 'text/html', body: html })
    : route.abort());
  // Run the real server handlers. Only replace the Google transport.
  await page.exposeFunction('invokeGas', (method, args) => {
    if (!['mailboxInfo', 'readPage', 'readTriagePage', 'changeHistory', 'readChanged', 'changeSelection'].includes(method)) {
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

test('protected trash needs confirmation and persists after reload', async ({ page }) => {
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

test('partial failure leaves the remaining mail visible and blocks a blind retry', async ({ page }) => {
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

test('history changes are staged until the reviewer accepts the new view', async ({ page }) => {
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

test('dashboard and server agree on protection and category precedence', async ({ page }) => {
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

test('Warsaw date filters include an entire day across both DST transitions', async ({ page }) => {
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

test('cancel leaves mail untouched, confirmed Triage moves it to the separate view', async ({ page }) => {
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
