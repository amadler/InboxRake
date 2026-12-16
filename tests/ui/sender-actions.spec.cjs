const { test, expect } = require('@playwright/test');
const { mailbox, message } = require('../gas.cjs');
const { openDashboard } = require('./openDashboard.cjs');

const button = (scope, name) => scope.getByRole('button', { name, exact: true });
const sender = (page, email) => page.getByText(email, { exact: true });
const panel = (page, email) => page.locator('details').filter({ has: sender(page, email) });
const anna = 'anna@example.org';
const bob = 'bob@example.org';
const other = () => message('b', { from: 'Bob <bob@example.org>' });
const old = Date.now() - 90 * 86400000;
const headers = { 'List-Id': 'Biuletyn <news.example.org>', 'List-Unsubscribe': '<mailto:stop@example.org>' };

function gate() {
  let release;
  const wait = new Promise(resolve => { release = resolve; });
  return { wait, release };
}

test('Kosz i Triage wykonują się kolejno bez blokowania listy', async ({ page }) => {
  const { app, writes } = mailbox([message('a'), other(), message('c', { from: 'Ewa <ewa@example.org>' })]);
  const trash = gate();
  const triage = gate();
  const change = app.changeSelection;
  const calls = [];
  app.changeSelection = async (...args) => {
    calls.push(args[0]);
    await (args[0] === 'trash' ? trash : triage).wait;
    return change(...args);
  };
  await openDashboard(page, app);
  await sender(page, anna).click();
  await button(panel(page, anna), 'Do kosza').click();
  await button(page, 'Przenieś do kosza').click();
  await expect(panel(page, anna).getByLabel('Zaznacz grupę')).toBeDisabled();
  await expect(button(panel(page, anna), 'Usuń wszystko')).toBeDisabled();

  await page.getByRole('searchbox').fill('Bob');
  await sender(page, bob).click();
  await panel(page, bob).getByLabel('Zaznacz grupę').check();
  await button(page.getByRole('complementary'), 'Triage').click();
  await button(page, 'Przenieś do Triage').click();
  await expect(page.getByText('W kolejce: 1')).toBeVisible();
  expect(calls).toEqual(['trash']);
  trash.release();
  await expect(page.getByText(/Przenoszę do Triage/)).toBeVisible();
  await page.getByRole('searchbox').clear();
  await sender(page, 'ewa@example.org').click();
  await panel(page, 'ewa@example.org').getByLabel('Zaznacz grupę').check();
  triage.release();
  await expect(page.getByText('Do Triage: 1 z 1')).toBeVisible();
  await expect(panel(page, 'ewa@example.org').getByLabel('Zaznacz grupę')).toBeChecked();
  expect(writes.map(item => item.id || item.ids)).toEqual(['a', ['b']]);
});

test('Historia z belki nie otwiera nadawcy i pozwala pracować z innym', async ({ page }) => {
  const { app } = mailbox([message('a'), other(), message('c', { date: old })]);
  const history = gate();
  const read = app.readSenderPage;
  app.readSenderPage = async (...args) => { await history.wait; return read(...args); };
  await openDashboard(page, app);
  await button(panel(page, anna), 'Pobierz całą historię nadawcy').click();
  await expect(button(panel(page, anna), 'Pobierz całą historię nadawcy')).toBeDisabled();
  await sender(page, bob).click();
  await panel(page, bob).getByLabel('Zaznacz grupę').check();
  history.release();
  await expect(button(panel(page, anna), 'Tylko wybrany okres')).toBeEnabled();
  await expect(panel(page, anna).getByLabel('Zaznacz grupę')).toBeHidden();
  await expect(panel(page, bob).getByLabel('Zaznacz grupę')).toBeChecked();
  await sender(page, anna).click();
  await expect(panel(page, anna).getByText('Pokaż wiadomości (2)')).toBeVisible();
});

test('Usuń wszystko obejmuje pełną historię i Triage tylko z podglądu, wypisuje raz', async ({ page }) => {
  const { app, mail, users, labels, writes } = mailbox([
    message('a', { headers }), other(),
    message('c', { headers, date: old, subject: 'Stare wydanie' }),
    message('d', { date: old, subject: 'Ważne', labels: ['Label_1', 'STARRED'] }),
  ]);
  labels.push({ id: 'Label_1', name: 'Triage' });
  const list = users.Messages.list;
  users.Messages.list = (user, options) => {
    if (!options.q.includes('from:')) return list();
    return options.pageToken ? { messages: [{ id: 'd' }, { id: 'b' }] }
      : { messages: [{ id: 'a' }, { id: 'c' }], nextPageToken: 'last' };
  };
  await openDashboard(page, app);
  await page.getByRole('searchbox').fill('Spotkanie');
  await button(panel(page, anna), 'Usuń wszystko').click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByText(/Wiadomości: 3 · Nadawcy: 1/)).toBeVisible();
  await expect(dialog.getByText(/Stare wydanie/)).toBeVisible();
  await expect(dialog.getByText(/^Ważne/)).toBeVisible();
  await expect(dialog.getByText(/stop@example.org/)).toBeVisible();
  await expect(dialog.getByRole('checkbox')).toBeChecked();
  const confirm = button(dialog, 'Przenieś do kosza');
  await expect(confirm).toBeDisabled();
  await dialog.getByRole('textbox').fill('delete');
  expect(writes).toEqual([]);
  mail.set('e', message('e'));
  await confirm.click();
  await expect(page.getByText(/Do kosza: 3 z 3.*wypisanie: 1/)).toBeVisible();
  expect(writes.map(item => item.id || item.action)).toEqual(['send', 'a', 'c', 'd']);
  await expect(sender(page, bob)).toBeVisible();
});

for (const optOut of [true, false]) {
  test(optOut ? 'Anulowanie i rezygnacja z wypisania' : 'Błąd wypisania nie zatrzymuje Kosza', async ({ page }) => {
    const { app, users, writes } = mailbox([message('a', { headers })]);
    let attempts = 0;
    users.Messages.send = () => { attempts++; throw new Error('Błąd Gmaila'); };
    await openDashboard(page, app);
    const remove = button(page, 'Usuń wszystko');
    await remove.click();
    const dialog = page.getByRole('dialog');
    await button(dialog, 'Anuluj').click();
    expect(attempts).toBe(0);
    expect(writes).toEqual([]);
    await remove.click();
    if (optOut) await dialog.getByRole('checkbox').uncheck();
    await button(dialog, 'Przenieś do kosza').click();
    await expect(page.getByText(/Do kosza: 1 z 1/)).toBeVisible();
    if (!optOut) await expect(page.getByText(/nie potwierdzono: 1/)).toBeVisible();
    expect(attempts).toBe(optOut ? 0 : 1);
    expect(writes.map(item => item.id)).toEqual(['a']);
  });
}

test('Błąd kolejnej strony historii nie pozwala zatwierdzić częściowego usunięcia', async ({ page }) => {
  const { app, writes } = mailbox([message('a', { headers })]);
  const read = app.readSenderPage;
  app.readSenderPage = (email, cursor) => {
    if (cursor) throw new Error('Błąd historii');
    return { ...read(email), next: 'last' };
  };
  await openDashboard(page, app);
  await button(page, 'Usuń wszystko').click();
  await expect(page.getByText(/Przerwano pobieranie.*Błąd historii/)).toBeVisible();
  await expect(page.getByRole('dialog')).toBeHidden();
  await expect(button(page, 'Usuń wszystko')).toBeEnabled();
  expect(writes).toEqual([]);
});

test('Błąd zapisu zatrzymuje oczekujące operacje do ponownego odczytu', async ({ page }) => {
  const { app, users, writes } = mailbox([message('a'), other()]);
  const first = gate();
  const change = app.changeSelection;
  const calls = [];
  app.changeSelection = async (...args) => {
    calls.push(args[0]);
    await first.wait;
    return change(...args);
  };
  users.Messages.trash = () => { throw new Error('Błąd zapisu'); };
  await openDashboard(page, app);
  await sender(page, anna).click();
  await button(panel(page, anna), 'Do kosza').click();
  await button(page, 'Przenieś do kosza').click();
  await sender(page, bob).click();
  await button(panel(page, bob), 'Do Triage').click();
  await button(page, 'Przenieś do Triage').click();
  await expect(page.getByText('W kolejce: 1')).toBeVisible();
  first.release();
  await expect(page.getByText(/Anulowano pozostałe zadania/)).toBeVisible();
  await expect(button(panel(page, bob), 'Do Triage')).toBeDisabled();
  await button(page, 'Odśwież').click();
  await expect(button(panel(page, bob), 'Do Triage')).toBeEnabled();
  expect(calls).toEqual(['trash']);
  expect(writes).toEqual([]);
});

test('Zatrzymanie pobierania nie pozwala usunąć części historii', async ({ page }) => {
  const { app, writes } = mailbox([message('a')]);
  const history = gate();
  const read = app.readSenderPage;
  app.readSenderPage = async (...args) => { await history.wait; return read(...args); };
  await openDashboard(page, app);
  await button(page, 'Usuń wszystko').click();
  await button(page, 'Zatrzymaj pobieranie').click();
  history.release();
  await expect(page.getByText(/Nic nie usunięto/)).toBeVisible();
  await expect(page.getByRole('dialog')).toBeHidden();
  expect(writes).toEqual([]);
});
