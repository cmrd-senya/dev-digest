import type { DevDigestApi } from './api-client.js';

/** What the tools need from the outside world; tests pass fakes. */
export interface ToolDeps {
  api: DevDigestApi;
  sleep: (ms: number) => Promise<void>;
  now: () => number;
}

export function realDeps(api: DevDigestApi): ToolDeps {
  return {
    api,
    sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
    now: () => Date.now(),
  };
}
