/** @param {{discover: () => string, install: () => Promise<void>}} options */
export function createCliSetup({ discover, install }) {
  let running = false;
  let failed = false;

  function status() {
    if (running) return 'installing';
    return failed ? 'failed' : discover();
  }

  return {
    status,
    start() {
      const state = status();
      if (state !== 'missing-cli' && state !== 'failed') return state;
      running = true;
      failed = false;
      void Promise.resolve().then(install).then(
        () => { failed = discover() !== 'ready'; },
        () => { failed = true; },
      ).finally(() => { running = false; });
      return 'installing';
    },
  };
}
