const { test, expect } = require('@playwright/test');
const { mailbox, message } = require('../gas.cjs');
const { openDashboard } = require('./openDashboard.cjs');

test('Pobieram pocztę z wybranego okresu', { tag: '@smoke' }, async ({ page }) => {
  const { app } = mailbox([
    message('a'),
    message('b', { from: 'Bob <bob@example.org>', date: Date.now() - 3 * 86400000 }),
  ]);
  await openDashboard(page, app);
  await expect(page.getByText('bob@example.org')).toBeVisible();
  await page.getByLabel('Okres', { exact: true }).selectOption('today');
  await expect(page.getByText('bob@example.org')).toBeHidden();
  await page.getByText('anna@example.org').click();
  await page.getByText('Pokaż wiadomości (1)').click();
  await expect(page.getByRole('link', { name: 'Spotkanie' })).toBeVisible();
});

test('Odkładam wiadomość do Triage', { tag: '@smoke' }, async ({ page }) => {
  const { app } = mailbox([message('a')]);
  await openDashboard(page, app);
  const sender = page.getByText('anna@example.org', { exact: true });
  await sender.click();
  await page.getByRole('button', { name: 'Do Triage', exact: true }).click();
  await page.getByRole('button', { name: 'Przenieś do Triage' }).click();
  await expect(sender).toBeHidden();
  await page.getByLabel('Typ wiadomości').selectOption({ label: 'Triage' });
  await expect(sender).toBeVisible();
});

test('Przenoszę wiadomość do Kosza', { tag: '@smoke' }, async ({ page }) => {
  const { app, writes } = mailbox([message('a')]);
  await openDashboard(page, app);
  await page.getByText('anna@example.org').click();
  await page.getByRole('button', { name: 'Do kosza', exact: true }).click();
  expect(writes).toEqual([]);
  await page.getByRole('button', { name: 'Przenieś do kosza' }).click();
  await expect(page.getByText('Brak wiadomości w tym widoku.')).toBeVisible();
  expect(writes).toEqual([{ action: 'trash', user: 'me', id: 'a' }]);
});

test('Wysyłam prośbę o wypisanie z listy', { tag: '@smoke' }, async ({ page }) => {
  const headers = { 'List-Id': 'Biuletyn <news.example.org>', 'List-Unsubscribe': '<mailto:stop@example.org>' };
  const { app, writes } = mailbox([message('a', { headers })]);
  await openDashboard(page, app);
  await page.getByRole('button', { name: 'Subskrypcje' }).click();
  await page.getByLabel('Biuletyn').check();
  await page.getByRole('button', { name: 'Wypisz zbiorczo' }).click();
  expect(writes).toEqual([]);
  await page.getByRole('button', { name: 'Potwierdź wypisanie' }).click();
  await expect(page.getByText(/wysłane maile: 1 · błędy: 0/)).toBeVisible();
  expect(writes.map(item => item.action)).toEqual(['send']);
});
