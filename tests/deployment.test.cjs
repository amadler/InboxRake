const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const { tmpdir } = require('node:os');
const { join } = require('node:path');
const { spawnSync } = require('node:child_process');

function installation(t) {
  const root = fs.mkdtempSync(join(tmpdir(), 'inboxrake-test-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  for (const file of ['deploy.cjs', 'aktualizuj.cjs', 'appsscript.json', 'PorzadekGmail.gs']) {
    fs.copyFileSync(join(__dirname, '..', file), join(root, file));
  }
  // The installer launches this specific local CLI. No real credentials or deployment files.
  const cli = join(root, 'node_modules/@google/clasp/build/src');
  fs.mkdirSync(cli, { recursive: true });
  fs.writeFileSync(join(cli, 'index.js'), `
    const fs = require('node:fs');
    const args = process.argv.slice(2);
    fs.appendFileSync('../calls', JSON.stringify(args) + '\\n');
    switch (args[0]) {
      case 'show-authorized-user': console.log(JSON.stringify({ loggedIn: true, email: 'user@example.org' })); break;
      case 'create-script': fs.writeFileSync('.clasp.json', JSON.stringify({ scriptId: 'private-test' })); break;
      case 'list-deployments': console.log('[]'); break;
      case 'push': break;
      case 'create-deployment': console.log(JSON.stringify({ deploymentId: 'panel-test' })); break;
      default: process.exitCode = 1;
    }
  `);
  function run(file, expected = 0) {
    const result = spawnSync(process.execPath, [file], {
      cwd: root, input: 'tak\n', encoding: 'utf8', timeout: 15000,
    });
    assert.equal(result.status, expected, result.stderr);
    return result;
  }
  return { root, run };
}

test('INS-01 @smoke Instalacja, ponowne otwarcie i aktualizacja zachowują prywatny adres', t => {
  const { root, run } = installation(t);
  const calls = () => fs.readFileSync(join(root, 'calls'), 'utf8').trim().split('\n').map(line => JSON.parse(line));
  run('deploy.cjs');
  const state = JSON.parse(fs.readFileSync(join(root, 'wdrozenie.json')));
  assert.equal(state.url, 'https://script.google.com/macros/s/panel-test/exec');
  const initial = calls();
  assert.deepEqual(initial.map(args => args[0]), ['show-authorized-user', 'create-script', 'list-deployments', 'push', 'create-deployment']);
  assert.ok(run('deploy.cjs').stdout.includes(state.url));
  assert.deepEqual(calls(), initial);
  fs.appendFileSync(join(root, 'PorzadekGmail.gs'), '\n// wersja 2');
  run('aktualizuj.cjs');
  assert.deepEqual(calls().at(-1).slice(0, 3), ['create-deployment', '--deploymentId', 'panel-test']);
  assert.ok(fs.readFileSync(join(root, 'projekt-gmail/PorzadekGmail.gs'), 'utf8').endsWith('// wersja 2'));
  const manifest = JSON.parse(fs.readFileSync(join(root, 'projekt-gmail/appsscript.json')));
  assert.deepEqual(manifest.webapp, { access: 'MYSELF', executeAs: 'USER_DEPLOYING' });
});

test('INS-02 @smoke Instalator odrzuca publiczny manifest przed połączeniem z Google', t => {
  const { root, run } = installation(t);
  const file = join(root, 'appsscript.json');
  const manifest = JSON.parse(fs.readFileSync(file));
  manifest.webapp.access = 'ANYONE';
  fs.writeFileSync(file, JSON.stringify(manifest));
  assert.match(run('deploy.cjs', 1).stderr, /Tylko ja/);
  assert.equal(fs.existsSync(join(root, 'calls')), false);
});
