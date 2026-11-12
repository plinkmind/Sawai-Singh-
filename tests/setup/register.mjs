import { register } from 'node:module';
// Deno globals the edge functions touch when loaded
globalThis.Deno ??= { env: { get: () => undefined } };
register('./npm-stub-hooks.mjs', import.meta.url);
