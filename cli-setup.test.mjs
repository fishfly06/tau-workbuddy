import assert from 'node:assert/strict';
import test from 'node:test';
import { createCliSetup } from './cli-setup.mjs';

test('shares one install across windows and reports ready only after the CLI is present', async () => {
  let present = false;
  const task = Promise.withResolvers();
  let runs = 0;
  const setup = createCliSetup({
    discover: () => present ? 'ready' : 'missing-cli',
    install: () => { runs++; return task.promise; },
  });
  assert.equal(setup.start(), 'installing');
  assert.equal(setup.start(), 'installing');
  assert.equal(setup.status(), 'installing');
  await Promise.resolve();
  assert.equal(runs, 1);
  present = true;
  task.resolve();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(setup.status(), 'ready');
  assert.equal(setup.start(), 'ready');
  assert.equal(runs, 1);
});

test('allows retry after an installer exits without placing the CLI', async () => {
  let present = false;
  const setup = createCliSetup({
    discover: () => present ? 'ready' : 'missing-cli',
    install: async () => {},
  });
  setup.start();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(setup.status(), 'failed');
  assert.equal(setup.start(), 'installing');
  present = true;
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(setup.status(), 'ready');
});

test('reports failure when npm leaves a CLI entry behind after a failed install', async () => {
  let present = false;
  const setup = createCliSetup({
    discover: () => present ? 'ready' : 'missing-cli',
    install: async () => {
      present = true;
      throw new Error('npm failed');
    },
  });
  setup.start();
  await new Promise(resolve => setImmediate(resolve));
  assert.equal(setup.status(), 'failed');
  assert.equal(setup.start(), 'installing');
  await new Promise(resolve => setImmediate(resolve));
});
