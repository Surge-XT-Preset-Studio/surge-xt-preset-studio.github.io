import test from 'node:test';
import assert from 'node:assert/strict';
import { SurgePreviewEngine } from '../js/preview-engine.js';

test('preview initialization timeout helper preserves fulfilled values', async () => {
  const engine = new SurgePreviewEngine();
  const result = await engine._withTimeout(Promise.resolve('ready'), 50, 'too slow');
  assert.equal(result, 'ready');
  assert.equal(engine.state, 'idle');
});

test('preview initialization timeout helper rejects stalled work', async () => {
  const engine = new SurgePreviewEngine();
  const started = Date.now();
  await assert.rejects(
    engine._withTimeout(new Promise(() => {}), 10, 'AudioWorklet module loading timed out.'),
    /AudioWorklet module loading timed out/,
  );
  assert.ok(Date.now() - started < 500, 'Timeout should reject promptly');
});
