import test from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs/promises';
import os from 'node:os';
import path from 'node:path';
import { execFileSync } from 'node:child_process';
import { CaseDefinitionSchema } from '../lib/cases';
import { previewDocument } from '../lib/preview-document';

test('playback policy precedes artifact content and keeps scripts opt-in', () => {
  const content = '<script>window.example=1</script>';
  const still = previewDocument(content, false),
    active = previewDocument(content, true);
  assert.ok(still.indexOf('Content-Security-Policy') < still.indexOf(content));
  assert.match(still, /script-src 'none'/);
  assert.match(still, /animation-play-state:paused/);
  assert.match(active, /script-src 'unsafe-inline'/);
  assert.match(active, /connect-src 'none'/);
  assert.match(active, /frame-src 'none'/);
  assert.match(active, /form-action 'none'/);
});
for (const id of [
  'kinetic-marble-lab',
  'firefly-garden',
  'pocket-rhythm',
  'map-route-planner-v2',
  'data-story-card-v2',
]) {
  test(`${id}: reference motion, interaction and reset pass; placeholder fails`, async () => {
    const base = path.resolve('cases/visual-code');
    const spec = CaseDefinitionSchema.parse(
      JSON.parse(await fs.readFile(path.join(base, `visual-${id}.case.json`), 'utf8')),
    );
    const grader = spec.graders.find((g) => g.type === 'exit_code');
    assert.ok(grader && grader.type === 'exit_code');
    const dir = await fs.mkdtemp(path.join(os.tmpdir(), 'oe-playground-'));
    try {
      execFileSync('bash', [path.join(base, spec.oracle!.solve!)], { cwd: dir });
      execFileSync('bash', ['-c', grader.command], { cwd: dir, timeout: 5000 });
      assert.equal(
        await fs.readFile(path.join(dir, `${id}.html`), 'utf8'),
        (await fs.readFile(path.join(base, 'reference', `${id}.html`), 'utf8')) + '\n',
      );
      for (const bad of spec.oracle!.known_bad!) {
        execFileSync('bash', [path.join(base, bad)], { cwd: dir });
        assert.throws(() =>
          execFileSync('bash', ['-c', grader.command], { cwd: dir, timeout: 5000, stdio: 'pipe' }),
        );
      }
    } finally {
      await fs.rm(dir, { recursive: true, force: true });
    }
  });
}

type Particle = { x: number; y: number; vx: number; vy: number };
type PlaygroundApi = {
  getState(): { time: number; score: number; particles: Particle[] };
  step(seconds: number): void;
  reset(): void;
  interact(lane: number): void;
};

async function loadScene(id: string) {
  const vm = await import('node:vm');
  const html = await fs.readFile('cases/visual-code/reference/' + id + '.html', 'utf8');
  // Parse the same standalone document that the local preview displays.
  const { parse } = require('next/dist/compiled/node-html-parser');
  const scripts = parse(html).querySelectorAll('script');
  assert.equal(scripts.length, 1, id + ' must have a single inline simulation');
  assert.ok(!scripts[0].hasAttribute('src'));
  const script = scripts[0].rawText;
  const nodes = new Map<string, any>();
  const noop = () => {};
  function get(key: string) {
    if (!nodes.has(key))
      nodes.set(key, {
        getContext: () => new Proxy({}, { get: () => noop, set: () => true }),
        textContent: '',
      });
    return nodes.get(key);
  }
  const win = {} as { playground: PlaygroundApi };
  let frames = 0;
  const context = {
    window: win,
    document: { querySelector: get, addEventListener: noop },
    requestAnimationFrame: () => ++frames,
    matchMedia: () => ({ matches: true }),
    Math,
  };
  vm.runInNewContext(script, context, { timeout: 1000 });
  return { get, api: win.playground, frames: () => frames };
}

test('reference demos start paused when reduced motion is requested', async () => {
  for (const id of ['kinetic-marble-lab', 'firefly-garden', 'pocket-rhythm']) {
    const { get, frames } = await loadScene(id);
    assert.equal(get('#pause').textContent, 'Resume');
    assert.equal(get('#clock').textContent, '0.0s');
    if (id !== 'pocket-rhythm') assert.equal(frames(), 0, 'paused scenes should not schedule work');
  }
});

for (const id of ['kinetic-marble-lab', 'firefly-garden']) {
  test(id + ': input is directional, bounded and reproducible, even with the clock paused', async () => {
    const { api, get, frames } = await loadScene(id);
    const initial = api.getState();
    function simulate(lane: number) {
      api.reset();
      api.interact(lane);
      assert.equal(api.getState().score, 1);
      assert.equal(get('#score').textContent, '1');
      assert.equal(api.getState().time, 0);
      for (let i = 0; i < 60; i++) api.step(1 / 60);
      return api.getState();
    }
    const left = simulate(0),
      right = simulate(3);
    assert.notDeepEqual(left.particles, right.particles);
    assert.deepEqual(left, simulate(0));
    if (id === 'firefly-garden') {
      const center = (ps: Particle[]) => ps.reduce((n, p) => n + p.x, 0) / ps.length;
      assert.ok(
        center(left.particles) < 250 && center(right.particles) > 650,
        'the swarm follows the chosen side',
      );
    }
    for (let i = 0; i < 360; i++) {
      if (i % 37 === 0) api.interact(i % 4);
      api.step(1 / 30);
      const { particles } = api.getState();
      assert.ok(
        particles.every(
          (p) => p.x >= 0 && p.x <= 900 && p.y >= 0 && p.y <= 400 && Number.isFinite(p.vx + p.vy),
        ),
      );
    }
    api.reset();
    assert.deepEqual(api.getState(), initial);
    assert.equal(frames(), 0);
    get('#pause').onclick();
    assert.equal(frames(), 1);
  });
}
