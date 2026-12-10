import assert from 'node:assert/strict';
import { afterEach, describe, it } from 'node:test';
import viteConfig from '../vite.config.ts';

type ConfigEnv = { mode: string; command: 'serve' | 'build'; isPreview: boolean };
const configFor = (env: Partial<ConfigEnv> = {}) =>
  (viteConfig as unknown as (env: ConfigEnv) => any)({
    mode: 'development', command: 'serve', isPreview: false, ...env,
  });
const previousOrigin = process.env.CRONO_API_ORIGIN;
afterEach(() => {
  if (previousOrigin === undefined) delete process.env.CRONO_API_ORIGIN;
  else process.env.CRONO_API_ORIGIN = previousOrigin;
});

describe('perfil crono-local de Vite', () => {
  it('usa el puerto 5175, proxy solo de CRONO y destino loopback controlado', () => {
    delete process.env.CRONO_API_ORIGIN;
    const config = configFor({ mode: 'crono-local' });
    assert.equal(config.server.host, '127.0.0.1');
    assert.equal(config.server.port, 5175);
    assert.equal(config.server.strictPort, true);
    assert.deepEqual(Object.keys(config.server.proxy), ['^/api/crono/v1(?:/|\\?|$)']);
    assert.equal(config.server.proxy['^/api/crono/v1(?:/|\\?|$)'].target, 'http://127.0.0.1:8790');
    assert.deepEqual(config.preview, { proxy: {} });
    process.env.CRONO_API_ORIGIN = 'http://127.0.0.1:9999';
    assert.equal(configFor({ mode: 'crono-local' }).server.proxy['^/api/crono/v1(?:/|\\?|$)'].target,
      'http://127.0.0.1:9999');
  });

  it('traduce solo el Origin localhost propio y deja intactos los ajenos', () => {
    delete process.env.CRONO_API_ORIGIN;
    const proxy = configFor({ mode: 'crono-local' }).server.proxy['^/api/crono/v1(?:/|\\?|$)'];
    let handler: ((outgoing: unknown, incoming: unknown) => void) | undefined;
    proxy.configure({ on(event: string, callback: typeof handler) {
      assert.equal(event, 'proxyReq');
      handler = callback;
    } });
    assert.ok(handler);
    const rewrite = (origin: string | undefined) => {
      const headers: Record<string, string> = {};
      handler!({ setHeader: (name: string, value: string) => { headers[name] = value; } },
        { headers: { origin, host: 'localhost:5175' } });
      return headers;
    };
    assert.deepEqual(rewrite('http://localhost:5175'), { Origin: 'http://127.0.0.1:5175' });
    assert.deepEqual(rewrite('http://127.0.0.1:5175'), {});
    assert.deepEqual(rewrite('https://evil.test'), {});
    assert.deepEqual(rewrite(undefined), {});
  });

  it('rechaza destinos incompatibles con el Host de CRONO', () => {
    for (const origin of ['https://crono.test.invalid', 'http://127.0.0.1:8790/path',
      'http://localhost:8790', 'http://[::1]:8790', 'http://127.1:8790', 'http://127.0.0.1',
      'http://127.0.0.1:80', 'http://127.0.0.1:65536']) {
      process.env.CRONO_API_ORIGIN = origin;
      assert.throws(() => configFor({ mode: 'crono-local' }), /CRONO_API_ORIGIN.*127\.0\.0\.1/, origin);
    }
    delete process.env.CRONO_API_ORIGIN;
    assert.throws(() => configFor({ mode: 'crono-local', command: 'build' }), /solo admite el servidor local/);
    assert.throws(() => configFor({ mode: 'crono-local', isPreview: true }), /solo admite el servidor local/);
  });

  it('conserva el proxy PULSO, sus destinos loopback y su reescritura de Origin', () => {
    const previous = process.env.PULSO_WORKER_ORIGIN;
    try {
      const route = '^/api/pulso(?:\\?|$)';
      delete process.env.PULSO_WORKER_ORIGIN;
      assert.equal(configFor().server.proxy[route].target, 'http://127.0.0.1:8787');
      for (const target of ['http://localhost:8787', 'http://[::1]:8787']) {
        process.env.PULSO_WORKER_ORIGIN = target;
        const pulso = configFor({ mode: 'pulso-local' });
        assert.deepEqual(Object.keys(pulso.server.proxy), [route]);
        const proxy = pulso.server.proxy[route];
        assert.equal(proxy.target, target);
        assert.equal(proxy.changeOrigin, true);
        let handler: ((outgoing: unknown, incoming: unknown) => void) | undefined;
        proxy.configure({ on(event: string, callback: typeof handler) {
          assert.equal(event, 'proxyReq');
          handler = callback;
        } });
        assert.ok(handler);
        const rewrite = (origin: string) => {
          const headers: Record<string, string> = {};
          handler({ setHeader: (name: string, value: string) => { headers[name] = value; } },
            { headers: { origin, host: 'localhost:5173' } });
          return headers;
        };
        assert.deepEqual(rewrite('http://localhost:5173'), { Origin: target });
        assert.deepEqual(rewrite('https://other.test'), {});
      }
    } finally {
      if (previous === undefined) delete process.env.PULSO_WORKER_ORIGIN;
      else process.env.PULSO_WORKER_ORIGIN = previous;
    }
  });
});
