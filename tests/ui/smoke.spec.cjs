const { test, expect } = require('@playwright/test');
const { mailbox, message } = require('../gas.cjs');
const { openDashboard } = require('./openDashboard.cjs');

const button = (scope, name) => scope.getByRole('button', { name, exact: true });
const sender = (page, email) => page.getByText(email, { exact: true });
const panel = (page, email) => page.locator('details').filter({ has: sender(page, email) });

const anna = 'anna@example.org';
const bob = 'bob@example.org';
const subjects = ['Spotkanie', 'Wyjazd', 'Faktura', 'Koncert', 'Piknik', 'Bilet'];

async function openMail(page) {
  // „Wyjazd” mieści się w miesiącu, ale wypada poza ręcznie wybrany okres.
  await page.clock.setFixedTime(new Date('2025-05-20T12:00Z'));
  const date = Date.parse('2025-05-18T12:00Z');
  const from = 'Bob <bob@example.org>';
  const { app } = mailbox([
    message('1', { date, subject: 'Spotkanie' }),
    message('2', { date: Date.parse('2025-05-03T12:00Z'), subject: 'Wyjazd' }),
    message('3', { date, subject: 'Faktura' }),
    message('4', { date, subject: 'Zostaw mnie' }),
    message('5', { date, from, subject: 'Koncert' }),
    message('6', { date, from, subject: 'Piknik' }),
    message('7', { date, from, subject: 'Bilet', labels: ['INBOX', 'STARRED'] }),
  ]);
  await openDashboard(page, app);
  await page.getByLabel('Okres', { exact: true }).selectOption({ label: 'Własny zakres' });
  await page.getByLabel('Od', { exact: true }).fill('2025-05-17');
  await page.getByLabel('Do', { exact: true }).fill('2025-05-19');
  await button(page, 'Pokaż').click();
  await expect(button(page, 'Odśwież')).toBeEnabled();
}

async function selectMail(page) {
  const first = panel(page, anna);
  await expect(first.getByText('Pokaż wiadomości (2)')).toBeVisible();
  await button(first, 'Pobierz całą historię nadawcy').click();
  await first.getByText('Pokaż wiadomości (3)').click();
  await first.getByText('Pokaż wiadomości (1)').click();
  for (const title of ['Spotkanie', 'Wyjazd', 'Faktura']) {
    await first.getByLabel('Zaznacz: ' + title).check();
  }

  const second = panel(page, bob);
  const ordinary = second.locator('section').filter({ has: page.getByRole('heading', { name: 'Pozostałe' }) });
  await ordinary.getByLabel('Zaznacz grupę').check();
  await second.getByText('Pokaż wiadomości (1)').click();
  await second.getByLabel('Zaznacz: Bilet').check();
  await expect(page.getByText('Zaznaczono: 6 · nadawcy: 2')).toBeVisible();
}

async function confirmSelection(page, word) {
  const trash = word === 'delete';
  const action = trash ? 'Do kosza' : 'Do Triage';
  await button(page.getByRole('complementary'), trash ? 'Do kosza' : 'Triage').click();
  const dialog = page.getByRole('dialog');
  for (const email of [anna, bob]) await dialog.getByText(email).click();
  await expect(dialog.getByRole('listitem')).toHaveCount(subjects.length);
  for (const subject of subjects) await expect(dialog.getByText(subject)).toBeVisible();
  const confirm = button(dialog, trash ? 'Przenieś do kosza' : 'Przenieś do Triage');
  await expect(confirm).toBeDisabled();
  const input = dialog.getByRole('textbox', { name: new RegExp(word) });
  await input.fill('test');
  await expect(confirm).toBeDisabled();
  await input.fill(word);
  await confirm.click();
  await expect(page.getByText(action + ': 6 z 6')).toBeVisible();
  await expect(sender(page, bob)).toBeHidden();
  // Niezaznaczona wiadomość nadal ma być dostępna.
  await page.getByRole('searchbox').fill('Zostaw mnie');
  await expect(page.getByRole('link', { name: 'Zostaw mnie' })).toBeVisible();
  await button(panel(page, anna), action).click();
  await expect(dialog.getByText('Zostaw mnie')).toBeVisible();
  await button(dialog, 'Anuluj').click();
  await expect(dialog).toBeHidden();
}

test('Kosz — usuwam wybrane wiadomości i sprawdzam pocztę po przeładowaniu', { tag: '@smoke' }, async ({ page }) => {
  await openMail(page);
  const filter = page.getByRole('searchbox');
  await filter.fill('Koncert');
  await expect(sender(page, bob)).toBeVisible();
  await expect(sender(page, anna)).toBeHidden();
  await sender(page, bob).click();
  await page.getByLabel('Zaznacz grupę').check();
  await button(page.getByRole('complementary'), 'Odznacz wszystkie').click();
  await expect(page.getByLabel('Zaznacz grupę')).not.toBeChecked();
  await filter.clear();
  await sender(page, anna).click();
  await selectMail(page);
  await confirmSelection(page, 'delete');
  await page.reload();
  await sender(page, anna).click();
  await panel(page, anna).getByText('Pokaż wiadomości (1)').click();
  await expect(page.getByRole('link', { name: 'Zostaw mnie' })).toBeVisible();
  await expect(sender(page, bob)).toBeHidden();
  await expect(page.getByText('Chronione i oznaczone gwiazdką')).toBeHidden();
});

test('Triage — zmieniam tryb otwierania i odnajduję odłożoną pocztę', { tag: '@smoke' }, async ({ page }) => {
  await openMail(page);
  const single = page.getByLabel('Jeden otwarty wątek');
  const history = email => button(panel(page, email), 'Pobierz całą historię nadawcy');
  const gmail = email => panel(page, email).getByRole('link', { name: 'Wszystkie od nadawcy w Gmailu' });
  await single.check();
  await sender(page, anna).click();
  await expect(gmail(anna)).toBeVisible();
  await sender(page, bob).click();
  await expect(gmail(bob)).toBeVisible();
  await expect(gmail(anna)).toBeHidden();
  await single.uncheck();
  await sender(page, anna).click();
  await expect(gmail(anna)).toBeVisible();
  await expect(gmail(bob)).toBeVisible();
  await history(anna).click();
  await button(panel(page, anna), 'Tylko wybrany okres').click();
  await expect(history(anna)).toBeVisible();
  await selectMail(page);
  await confirmSelection(page, 'triage');

  // Po przeładowaniu Triage musi pobrać wiadomości ze skrzynki.
  await page.reload();
  await expect(button(page, 'Odśwież')).toBeEnabled();
  await page.getByLabel('Typ wiadomości').selectOption({ label: 'Triage' });
  await expect(page.getByText('Wczytano Triage: 6')).toBeVisible();
  for (const email of [anna, bob]) {
    await sender(page, email).click();
    const groups = panel(page, email).getByText(/^Pokaż wiadomości/);
    for (const group of await groups.all()) await group.click();
  }
  for (const name of subjects) await expect(page.getByRole('link', { name, exact: true })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Zostaw mnie' })).toBeHidden();
});

test('Subskrypcje — wyszukuję listy i potwierdzam wypisanie z dwóch', { tag: '@smoke' }, async ({ page }) => {
  function newsletter(id, name, date) {
    return message(id, {
      date, from: name + ' <news' + id + '@example.org>',
      headers: {
        'List-Id': name + ' <list' + id + '.example.org>',
        'List-Unsubscribe': '<mailto:stop' + id + '@example.org>',
      },
    });
  }
  const older = Date.now() - 90 * 86400000;
  const current = newsletter('1', 'Kultura');
  const promo = newsletter('2', 'Oferty', older);
  const other = newsletter('3', 'Podróże', older);
  const { app, users } = mailbox([current, promo, other]);
  users.Messages.list = (_, { q }) => ({
    messages: q.includes(' -category:promotions') ? [other] : q.includes(' category:promotions') ? [promo] : [current],
  });
  await openDashboard(page, app);
  await button(page, 'Subskrypcje').click();
  await expect(page.getByLabel('Kultura')).toBeVisible();
  await button(page, 'Szukaj starszych promocji').click();
  await expect(page.getByLabel('Oferty')).toBeVisible();
  await button(page, 'Przeszukaj też pozostałą pocztę').click();
  await page.getByLabel('Oferty').check();
  await button(page, 'Odznacz wszystkie').click();
  await expect(page.getByLabel('Oferty')).not.toBeChecked();
  await page.getByLabel('Podróże').check();
  await page.getByLabel('Kultura').check();
  await button(page, 'Wypisz zbiorczo').click();
  const dialog = page.getByRole('dialog');
  await expect(dialog.getByText('Kultura', { exact: true })).toBeVisible();
  await expect(dialog.getByText('Podróże', { exact: true })).toBeVisible();
  await expect(dialog.getByText('Oferty', { exact: true })).toBeHidden();
  await button(dialog, 'Potwierdź wypisanie').click();
  await expect(dialog.getByText(/wysłane maile: 2 · błędy: 0/)).toBeVisible();
  await button(dialog, 'Zamknij').click();
  await expect(page.getByLabel('Oferty')).toBeEnabled();
  await button(page, 'Poczta').click();
  await expect(sender(page, 'news1@example.org')).toBeVisible();
});

test('Synchronizacja — pokazuję nową pocztę i pobieram ją ponownie po wyczyszczeniu danych', { tag: '@smoke' }, async ({ page }) => {
  const { app, mail, users } = mailbox([message('a')]);
  await openDashboard(page, app);
  await expect(sender(page, anna)).toBeVisible();
  mail.set('b', message('b', { from: 'Bob <bob@example.org>' }));
  users.History.list = () => ({
    historyId: '101',
    history: [{ messagesAdded: [{ message: { id: 'b' } }] }],
  });
  await button(page, 'Odśwież').click();
  await button(page, 'Pokaż zmiany').click();
  await expect(sender(page, bob)).toBeVisible();

  page.once('dialog', dialog => dialog.accept());
  await button(page, 'Wyczyść lokalne dane').click();
  await expect(page.getByText('Wyczyszczono lokalne dane panelu.')).toBeVisible();
  await page.reload();
  await expect(button(page, 'Pobierz dane')).toBeEnabled();
  await expect(sender(page, anna)).toBeHidden();
  await expect(sender(page, bob)).toBeHidden();
  await button(page, 'Pobierz dane').click();
  await expect(sender(page, anna)).toBeVisible();
  await expect(sender(page, bob)).toBeVisible();
});
