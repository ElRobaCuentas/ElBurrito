import assert from 'node:assert/strict';
import {readFile} from 'node:fs/promises';
import {test} from 'node:test';
import {ChildProcess} from 'node:child_process';
import {loadConfiguration} from '../../FirebaseLab/lab.js';
import {seedDedicatedLab, verifyHub, verifyInitialState} from './t07_b_seed.mjs';

const rules = JSON.parse(await readFile(new URL('../../FirebaseLab/database.rules.json', import.meta.url), 'utf8'));
const defaults = {
  tenants: {tenants: []},
  accounts: {kind: 'identitytoolkit#DownloadAccountResponse', users: []},
  root: null,
  rules,
  hub: {pid: 123, origins: ['http://127.0.0.1:4400']},
  emulators: {
    auth: {host: '127.0.0.1', port: 9099},
    database: {host: '127.0.0.1', port: 9000},
    hub: {host: '127.0.0.1', port: 4400},
  },
};

function requests(changes = {}) {
  const state = {...defaults, ...changes};
  const calls = [];
  return {calls, request: async (address, options = {}) => {
    const url = new URL(address);
    calls.push({url, method: options.method ?? 'GET'});
    assert.equal(url.protocol, 'http:');
    assert.equal(url.hostname, '127.0.0.1');
    if (url.port === '4400') return url.pathname === '/' ? state.hub : state.emulators;
    if (url.pathname.endsWith('/tenants')) return state.tenants;
    if (url.pathname.endsWith('/accounts:batchGet')) return state.accounts;
    assert.equal(url.searchParams.get('ns'), 'demo-el-burrito-i03i04');
    return url.pathname === '/.json' ? state.root : state.rules;
  }};
}

test('preflight acepta exclusivamente el estado inicial esperado', async () => {
  const {request, calls} = requests();
  await verifyHub(123, request);
  await verifyInitialState(request);
  assert.equal(calls.length, 6);
  assert.ok(calls.every(call => call.method === 'GET'));
});

for (const [name, change] of [
  ['otro proceso', {hub: {...defaults.hub, pid: 456}}],
  ['origen externo', {hub: {...defaults.hub, origins: ['http://example.invalid:4400']}}],
  ['puerto incorrecto', {emulators: {...defaults.emulators, auth: {host: '127.0.0.1', port: 9098}}}],
]) {
  test(`rechaza ${name} sin escrituras`, async () => {
    const {request, calls} = requests(change);
    await assert.rejects(verifyHub(123, request));
    assert.ok(calls.every(call => call.method === 'GET'));
  });
}

for (const [name, change] of [
  ['tenant existente', {tenants: {tenants: [{tenantId: 'other'}]}}],
  ['tenants inciertos', {tenants: {}}],
  ['cuenta existente', {accounts: {...defaults.accounts, users: [{localId: 'other'}]}}],
  ['cuentas paginadas', {accounts: {...defaults.accounts, nextPageToken: 'next'}}],
  ['cuentas inciertas', {accounts: {}}],
  ['datos RTDB existentes', {root: {existing: true}}],
  ['reglas modificadas', {rules: {rules: {'.read': true}}}],
]) {
  test(`rechaza ${name} sin escrituras`, async () => {
    const {request, calls} = requests(change);
    await assert.rejects(verifyInitialState(request));
    assert.ok(calls.every(call => call.method === 'GET'));
  });
}

test('rechaza un proceso ajeno antes de acceder a la red', async () => {
  const config = await loadConfiguration();
  const original = globalThis.fetch;
  globalThis.fetch = () => { throw new Error('No debe acceder a la red'); };
  try {
    await assert.rejects(seedDedicatedLab(new ChildProcess(), config), /proceso propio/);
  } finally {
    globalThis.fetch = original;
  }
});
