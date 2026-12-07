// La preparación se ejecuta únicamente desde el arranque dedicado de FirebaseLab.
import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {ChildProcess} from 'node:child_process';
import {PROJECT_ID, ROOT, validateConfiguration, checkEmulators, isOwnedLabProcess} from '../../FirebaseLab/lab.js';
import path from 'node:path';
import {fileURLToPath} from 'node:url';

const email = 'crono-piloto@burrito.invalid';
const password = 'Crono-GPS-Lab-2026!';
const bus = 'CRONO-GPS-01';
const name = 'Ana Laboratorio';
const rulesFile = new URL(
  '../../FirebaseLab/rules/i03-i04-t03-r01-r03-r11-piloto-remote-stop.rules.json',
  import.meta.url,
);
const owner = {Authorization: 'Bearer owner'};

function rtdb(path = '', token) {
  const url = new URL(`http://127.0.0.1:9000/${path}.json`);
  url.searchParams.set('ns', PROJECT_ID);
  if (token) url.searchParams.set('auth', token);
  return url;
}

async function json(url, {method = 'GET', body, headers = {}, status = 200} = {}) {
  const response = await fetch(url, {
    method,
    headers: body === undefined ? headers : {...headers, 'Content-Type': 'application/json'},
    body: body === undefined ? undefined : JSON.stringify(body),
    redirect: 'error',
    signal: AbortSignal.timeout(5000),
  });
  assert.equal(response.status, status, `${method} ${new URL(url).pathname}`);
  return response.json();
}

export async function verifyHub(pid, request = json) {
  const hub = await request('http://127.0.0.1:4400/');
  assert.equal(hub.pid, pid, 'El hub no pertenece al proceso iniciado por FirebaseLab.');
  assert.deepEqual(hub.origins, ['http://127.0.0.1:4400']);
  const emulators = await request('http://127.0.0.1:4400/emulators');
  for (const [name, port] of [['auth', 9099], ['database', 9000], ['hub', 4400]]) {
    assert.equal(emulators[name]?.host, '127.0.0.1', `Host incompatible: ${name}.`);
    assert.equal(emulators[name]?.port, port, `Puerto incompatible: ${name}.`);
  }
}

export async function verifyInitialState(request = json) {
  const authBase = 'http://127.0.0.1:9099/identitytoolkit.googleapis.com';
  const tenants = await request(`${authBase}/v2/projects/${PROJECT_ID}/tenants`, {headers: owner});
  assert.ok(Array.isArray(tenants.tenants) && tenants.tenants.length === 0 && !tenants.nextPageToken,
    'Auth contiene tenants o su estado es incierto.');
  const accounts = await request(`${authBase}/v1/projects/${PROJECT_ID}/accounts:batchGet?maxResults=1`, {headers: owner});
  assert.ok(accounts?.kind === 'identitytoolkit#DownloadAccountResponse' &&
    Array.isArray(accounts.users) && accounts.users.length === 0 && !accounts.nextPageToken,
    'Auth contiene cuentas o su estado es incierto.');
  assert.equal(await request(rtdb(), {headers: owner}), null,
    'RTDB ya tiene datos; usar solo un laboratorio recién iniciado.');
  const initialRules = JSON.parse(await readFile(path.join(ROOT, 'database.rules.json'), 'utf8'));
  assert.deepEqual(await request(rtdb('.settings/rules'), {headers: owner}), initialRules,
    'Las reglas iniciales no corresponden a FirebaseLab.');
}

export async function seedDedicatedLab(child, config) {
  validateConfiguration(config);
  assert.ok(child instanceof ChildProcess && isOwnedLabProcess(child) && child.pid &&
    child.exitCode === null && child.signalCode === null,
  'Se requiere el proceso propio de FirebaseLab.');
  await verifyHub(child.pid);
  await checkEmulators(config);
  await verifyInitialState();
  const rules = JSON.parse(await readFile(rulesFile, 'utf8'));
  assert.equal(rules.rules.ubicacion_buses['.read'], true);
  assert.ok(child.exitCode === null && child.signalCode === null, 'El laboratorio ya no está activo.');
  assert.equal((await json('http://127.0.0.1:4400/')).pid, child.pid,
    'El proceso del laboratorio cambió durante la preparación.');

  const authUrl = 'http://127.0.0.1:9099/identitytoolkit.googleapis.com/v1/accounts:signUp?key=demo-api-key';
  const {localId: uid, idToken} = await json(authUrl, {
    method: 'POST', body: {email, password, returnSecureToken: true},
  });
  assert.ok(uid && idToken, 'Auth local no emitió una identidad técnica.');
  const {year, month} = Object.fromEntries(new Intl.DateTimeFormat('en', {
    timeZone: 'America/Lima', year: 'numeric', month: '2-digit',
  }).formatToParts().map(({type, value}) => [type, value]));
  const period = `${year}-${month}`;
  const directory = { 'conductor-lab-01': {nombreVisible: name} };

  await json(rtdb('.settings/rules'), {method: 'PUT', headers: owner, body: rules});
  assert.deepEqual(await json(rtdb('.settings/rules'), {headers: owner}), rules);
  await json(rtdb(), {method: 'PATCH', headers: owner, body: {
    pilotos: {[uid]: true},
    buses: {[bus]: {activo: true}},
    busOperativo: bus,
    directorioMensualPiloto: {[period]: directory},
  }});

  assert.deepEqual(await json(rtdb(`administradores/${uid}`, idToken), {status: 401}),
    {error: 'Permission denied'});
  assert.equal(await json(rtdb('busOperativo', idToken)), bus);
  assert.deepEqual(await json(rtdb(`directorioMensualPiloto/${period}`, idToken)), directory);
  assert.equal(await json(rtdb('ubicacion_buses')), null, 'La prueba comienza sin telemetría.');
  console.log(`Fixture T07-B listo: ${email} | ${bus} | ${name} | ${period} (Lima).`);
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  console.error('Usar: node FirebaseLab/lab.js t07-b');
  process.exitCode = 1;
}
