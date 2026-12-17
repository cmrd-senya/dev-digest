import { describe, it, expect } from 'vitest';
import Fastify, { type RouteOptions } from 'fastify';
import { serializerCompiler, validatorCompiler } from 'fastify-type-provider-zod';
import briefRoutes from '../src/modules/brief/routes.js';
import { BRIEF_RATE_LIMIT } from '../src/modules/brief/constants.js';

/** AC-11: rate limiting is off in tests, so check the route config itself. */
describe('brief routes', () => {
  it('POST /pulls/:id/brief has its own tighter rateLimit; GET has none', async () => {
    const app = Fastify();
    app.setValidatorCompiler(validatorCompiler);
    app.setSerializerCompiler(serializerCompiler);
    app.decorate('container', { brief: {} } as never);
    const captured: RouteOptions[] = [];
    app.addHook('onRoute', (r) => {
      captured.push(r);
    });
    await app.register(briefRoutes);
    await app.ready();

    const post = captured.find((r) => r.method === 'POST' && r.url === '/pulls/:id/brief');
    const get = captured.find((r) => r.method === 'GET' && r.url === '/pulls/:id/brief');
    expect(post).toBeDefined();
    expect(get).toBeDefined();
    expect((post!.config as { rateLimit?: unknown }).rateLimit).toEqual(BRIEF_RATE_LIMIT);
    expect((get!.config as { rateLimit?: unknown } | undefined)?.rateLimit).toBeUndefined();
    expect(BRIEF_RATE_LIMIT.max).toBeLessThan(120);
    await app.close();
  });
});
