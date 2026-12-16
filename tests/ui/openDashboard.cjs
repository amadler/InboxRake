const { expect } = require('@playwright/test');

async function openDashboard(page, app) {
  const url = 'https://inboxrake.test/';
  const html = app.page_('user@example.org');
  await page.route('**/*', route => route.request().url() === url
    ? route.fulfill({ contentType: 'text/html', body: html })
    : route.abort());
  // Run the real server handlers. Only replace the Google transport.
  await page.exposeFunction('invokeGas', async (method, args) => {
    if (!['mailboxInfo', 'readPage', 'readTriagePage', 'changeHistory', 'readChanged', 'changeSelection',
      'readSenderPage', 'scanSubscriptionPage', 'unsubscribeCandidates', 'prepareUnsubscribe',
      'executeUnsubscribe'].includes(method)) {
      throw new Error('Unexpected RPC: ' + method);
    }
    return structuredClone(await app[method](...args));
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

module.exports = { openDashboard };
