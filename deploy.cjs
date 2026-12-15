const fs = require('node:fs');
const path = require('node:path');
const {spawnSync} = require('node:child_process');
const {createInterface} = require('node:readline/promises');

const root = __dirname;
const project = path.join(root, 'projekt-gmail');
const config = path.join(project, '.clasp.json');
const state = path.join(root, 'wdrozenie.json');
const cli = path.join(root, 'node_modules', '@google', 'clasp', 'build', 'src', 'index.js');
const description = 'Porzadek w mailach - prywatny panel';
const readJson = file => JSON.parse(fs.readFileSync(file, 'utf8'));
const validId = value => typeof value === 'string' && /^[A-Za-z0-9_-]+$/.test(value);

function saveState(record) {
  const temporary = state + '.tmp';
  fs.writeFileSync(temporary, JSON.stringify(record, null, 2) + '\n', {mode:0o600});
  fs.renameSync(temporary, state);
}

function clasp(args, json = false) {
  const result = spawnSync(process.execPath, [cli, ...args, ...(json ? ['--json'] : [])], {
    cwd:project, encoding:'utf8', stdio:json ? ['inherit','pipe','inherit'] : 'inherit'
  });
  if (result.error) throw result.error;
  if (result.status !== 0) {
    if (json && result.stdout) console.error(result.stdout.trim());
    throw new Error('Błąd clasp przy ' + args[0] + '.');
  }
  return json ? JSON.parse(result.stdout) : undefined;
}

async function confirmAccount(previous) {
  let account = clasp(['show-authorized-user'], true);
  if (!account.loggedIn) {
    clasp(['login']);
    account = clasp(['show-authorized-user'], true);
  }
  const email = account.email?.toLowerCase();
  if (!account.loggedIn || !email) throw new Error('Nie udało się ustalić konta zalogowanego w clasp.');
  if (previous.owner && previous.owner !== email) {
    throw new Error('To wdrożenie jest zapisane dla konta ' + previous.owner + '. Aktywne konto clasp to ' + email + '.');
  }
  const input = createInterface({input:process.stdin,output:process.stdout});
  try {
    const answer = await input.question('Wdrożyć prywatny panel na koncie ' + email + '? [t/N] ');
    return /^t(?:ak)?$/i.test(answer.trim()) ? email : null;
  } finally {
    input.close();
  }
}

function assertPrivateManifest() {
  const manifest = readJson(path.join(root,'appsscript.json'));
  if (manifest.webapp?.access !== 'MYSELF' || manifest.webapp?.executeAs !== 'USER_DEPLOYING') {
    throw new Error('Instalator wymaga dostępu Tylko ja i uruchamiania jako właściciel.');
  }
}

async function deploy() {
  assertPrivateManifest();
  let previous = fs.existsSync(state) ? readJson(state) : {};
  if (previous.url) {
    if (!validId(previous.scriptId) || !fs.existsSync(config) || readJson(config).scriptId !== previous.scriptId ||
        !/^https:\/\/script\.google\.com\/macros\/s\/[A-Za-z0-9_-]+\/exec$/.test(previous.url)) {
      throw new Error('Sprawdź lokalne pliki projektu i zapisany adres wdrożenia.');
    }
    console.log('Adres już utworzonego panelu:', previous.url);
    return;
  }
  fs.mkdirSync(project, {recursive:true});
  const owner = await confirmAccount(previous);
  if (!owner) {
    console.log('Anulowano instalację.');
    return;
  }
  if (!fs.existsSync(config)) {
    if (previous.scriptId || previous.creating || fs.readdirSync(project).length) {
      throw new Error('Instalacja projektu została przerwana. Sprawdź swoje projekty w https://script.google.com/home.');
    }
    previous = {owner,creating:true};
    saveState(previous);
    clasp(['create-script','--type','webapp','--title','Porządek w mailach']);
  }
  const {scriptId} = readJson(config);
  const knownProject = previous.owner === owner && previous.creating === true && !previous.scriptId;
  if (!validId(scriptId) || (previous.scriptId !== scriptId && !knownProject)) {
    throw new Error('Ten katalog zawiera projekt poza instalatorem. Uruchom nową instalację z osobnego katalogu.');
  }
  saveState({owner,scriptId});
  console.log('Edytor: https://script.google.com/home/projects/' + scriptId + '/edit');

  const deployments = clasp(['list-deployments'], true);
  const existing = deployments.filter(item => item.description === description && validId(item.deploymentId) && item.versionNumber > 0);
  if (existing.length > 1) throw new Error('Znaleziono kilka wdrożeń instalatora. Sprawdź je w Apps Script.');
  let deploymentId = existing[0]?.deploymentId;
  if (!deploymentId) {
    fs.copyFileSync(path.join(root,'PorzadekGmail.gs'),path.join(project,'PorzadekGmail.gs'));
    fs.copyFileSync(path.join(root,'appsscript.json'),path.join(project,'appsscript.json'));
    clasp(['push','--force']);
    deploymentId = clasp(['create-deployment','--description',description], true).deploymentId;
  }
  if (!validId(deploymentId)) throw new Error('Sprawdź wdrożenia w edytorze Apps Script.');
  const url = 'https://script.google.com/macros/s/' + deploymentId + '/exec';
  saveState({owner,scriptId,url});
  console.log('Prywatny panel:',url);
  console.log('Otwórz adres na tym samym koncie Google i zatwierdź dostęp do Gmaila oraz połączeń HTTPS.');
}

deploy().catch(error => {
  console.error(error.message);
  console.error('Ustawienia Apps Script API: https://script.google.com/home/usersettings');
  process.exitCode = 1;
});
