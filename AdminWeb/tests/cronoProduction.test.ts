import assert from 'node:assert/strict';
import { it } from 'node:test';
import { fileURLToPath } from 'node:url';
import { build } from 'vite';

const root = fileURLToPath(new URL('../', import.meta.url));
const envEntry = fileURLToPath(new URL('../src/shared/config/env.ts', import.meta.url));

it('el build de producción no habilita CRONO ni incorpora loopback', async () => {
  const result = await build({ root, envDir: false, logLevel: 'error',
    build: { write: false, lib: { entry: envEntry, formats: ['es'] } } });
  const outputs = Array.isArray(result) ? result : [result];
  const code = outputs.flatMap(output => 'output' in output ? output.output : [])
    .filter(output => output.type === 'chunk').map(output => output.code).join('\n');
  const config = await import(`data:text/javascript;base64,${Buffer.from(code).toString('base64')}`);
  assert.equal(config.readCronoApiUrl(), null);
  assert.equal(config.readCronoApiUrl(false, 'crono-local'), null);
  assert.equal(config.readCronoApiUrl(true, 'pulso-local'), null);
  assert.equal(code.includes('127.0.0.1:8790'), false);
  assert.equal(code.includes('/api/crono/v1'), true);
});

it('el perfil crono-local solo admite el servidor de desarrollo', async () => {
  await assert.rejects(build({ root, mode: 'crono-local', envDir: false, logLevel: 'error',
    build: { write: false, lib: { entry: envEntry, formats: ['es'] } } }),
  /El modo CRONO solo admite el servidor local de desarrollo/);
});
