const fs = require('node:fs');
const path = require('node:path');
const {spawnSync} = require('node:child_process');
const root = [__dirname, path.dirname(__dirname)].find(dir => fs.existsSync(path.join(dir, 'wdrozenie.json')));
if (!root) {
  console.error('Rozpakuj poprawke do katalogu z plikiem wdrozenie.json.');
  process.exit(1);
}
const project = path.join(root, 'projekt-gmail');
const cli = path.join(root, 'node_modules/@google/clasp/build/src/index.js');
const config = path.join(project, '.clasp.json');
const state = path.join(root, 'wdrozenie.json');
const read = file => JSON.parse(fs.readFileSync(file, 'utf8'));



function clasp(args, json = false) {
  const cmd = [cli, ...args];
  if (json) cmd.push('--json');
  const result = spawnSync(process.execPath, cmd, {
    cwd:project, encoding:'utf8', stdio:json ? ['inherit','pipe','inherit'] : 'inherit'
  });
  if (result.error) throw result.error;
  if (result.status !== 0) {
    if (json && result.stdout) console.error(result.stdout);
    throw new Error('Błąd clasp przy ' + args[0]);
  }
  if (json) return JSON.parse(result.stdout);
}

function update() {
  const {scriptId, url} = read(state);
  if (!scriptId || read(config).scriptId !== scriptId) throw new Error('Niezgodny projekt.');
  const match = /^https:\/\/script\.google\.com\/macros\/s\/([a-zA-Z0-9_-]+)\/exec$/.exec(url);
  if (!match) throw new Error('Sprawdź adres w pliku wdrozenie.json.');
  const manifestFile = path.join(project, 'appsscript.json');
  const manifest = read(manifestFile);
  if (manifest.webapp?.access !== 'MYSELF' || manifest.webapp?.executeAs !== 'USER_DEPLOYING') {
    throw new Error('Wymagany prywatny projekt.');
  }
  if (!clasp(['show-authorized-user'], true).loggedIn) clasp(['login']);
  const target = path.join(project,'PorzadekGmail.gs');
  const backup = path.join(root,'PorzadekGmail-przed-poprawka-licznikow.gs.bak');
  if (!fs.existsSync(backup)) fs.copyFileSync(target,backup);
  const scope = 'https://www.googleapis.com/auth/script.external_request';
  if (!manifest.oauthScopes?.includes('https://www.googleapis.com/auth/gmail.modify')) {
    throw new Error('Manifest nie zawiera istniejącego zakresu gmail.modify.');
  }
  const manifestBackup = path.join(root, 'appsscript-przed-poprawka-licznikow.json.bak');
  if (!fs.existsSync(manifestBackup)) fs.copyFileSync(manifestFile, manifestBackup);
  manifest.oauthScopes = [...new Set([...manifest.oauthScopes, scope])];
  fs.writeFileSync(manifestFile, JSON.stringify(manifest, null, 2) + '\n');
  fs.copyFileSync(path.join(__dirname,'PorzadekGmail.gs'),target);
  clasp(['push','--force']);
  const result = clasp(['create-deployment','--deploymentId',match[1],'--description','Spójne liczniki widoku i synchronizacji'],true);
  if (result.deploymentId !== match[1]) throw new Error('Sprawdź identyfikator wdrożenia w Apps Script.');
  console.log('Zaktualizowano dashboard:',url);
}
try {
  update();
} catch (error) {
  console.error(error.message);
  process.exitCode = 1;
}
