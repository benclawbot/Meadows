import test from 'node:test';
import assert from 'node:assert/strict';
import { runInNewContext } from 'node:vm';
import { buildSync } from 'esbuild';

// Exercise the real main entry point without a GPU, microphone or motion sensor.
const bundle = buildSync({
  entryPoints: [new URL('../src/main.js', import.meta.url).pathname],
  bundle: true, write: false, format: 'cjs', loader: { '.mp3': 'empty' },
  external: ['./meadow-view.js', './estuary-art.js', './score.js'],
  footer: { js: 'globalThis.control = sampleControl;' },
}).outputFiles[0].text;

class Target extends EventTarget {
  style = {};
  emit(type, fields = {}) { this.dispatchEvent(Object.assign(new Event(type), fields)); }
  showModal() { this.open = true; }
  close() { this.open = false; }
  focus() {}
  setPointerCapture() {}
}

async function session() {
  const window = new Target(), document = new Target(), elements = new Map();
  const frames = new Map(), timers = new Map(), draws = [];
  let now = 0, id = 0;
  const el = document.getElementById = name => {
    if (!elements.has(name)) elements.set(name, new Target());
    return elements.get(name);
  };
  Object.assign(window, {
    isSecureContext: true, DeviceOrientationEvent: {},
    setTimeout(fn, delay) { timers.set(++id, { fn, at: now + delay }); return id; },
    clearTimeout: key => timers.delete(key)
  });
  const context = {
    document, window, console, screen: {}, performance: { now: () => now },
    matchMedia: q => ({ matches: q.includes('coarse') }),
    requestAnimationFrame(fn) { frames.set(++id, fn); return id; },
    cancelAnimationFrame: key => frames.delete(key),
    require: () => ({
      createMeadowView: () => ({ reset() {}, draw(flight, t, dt) { draws.push({ t, dt }); } }),
      loadEstuaryArt: async () => ({}),
      MeadowScore: class { async start() {} pause() {} update() {} setLevel() {} }
    })
  };
  runInNewContext(bundle, context);
  await new Promise(resolve => setImmediate(resolve));
  el('begin').emit('click');
  function advance(ms) {
    now += ms;
    for (const [key, timer] of timers) if (timer.at <= now) {
      timers.delete(key);
      timer.fn();
    }
    for (const [key, fn] of [...frames]) { frames.delete(key); fn(now); }
  }
  return { window, el, advance, draws, frames, control: context.control };
}

test('tilt dropout, invalid samples, drag fallback, fresh neutral and explicit touch override', async () => {
  const { window, el, advance, control } = await session();
  const tilt = gamma => window.emit('deviceorientation', { beta: 45, gamma });
  tilt(1); tilt(23);
  assert.ok(control().x > .5);
  advance(1100); tilt(23); advance(1000);
  assert.ok(control().x > .5);
  tilt(null); advance(300);
  assert.equal(control().x, 0);
  assert.equal(el('gust').hidden, false);
  el('meadow').emit('pointerdown', { pointerType: 'touch', pointerId: 2, clientX: 0, clientY: 0 });
  el('meadow').emit('pointermove', { pointerId: 2, clientX: 75, clientY: 0 });
  tilt(23);
  assert.ok(control().x > .5);
  window.emit('pointerup', { pointerId: 2 });
  tilt(23);
  assert.equal(control().x, 0);
  assert.equal(el('gust').hidden, true);
  el('reset-tilt').emit('click');
  advance(3499);
  assert.equal(el('gust').hidden, true);
  advance(2);
  assert.equal(el('gust').hidden, false);
  el('pause').emit('click');
  el('change-input').emit('click');
  tilt(5); tilt(24);
  assert.equal(el('gust').hidden, false);
  assert.equal(control().x, 0);
});

test('pause suspends drawing; resize draws once with frozen time; resume resets the clock', async () => {
  const { el, window, advance, frames, draws } = await session();
  advance(16);
  el('pause').emit('click');
  const count = draws.length, t = draws.at(-1).t;
  advance(10000);
  assert.equal(draws.length, count);
  window.emit('resize'); window.emit('resize'); advance(50);
  assert.equal(draws.length, count + 1);
  assert.deepEqual(draws.at(-1), { t, dt: 0 });
  assert.equal(frames.size, 0);
  advance(5000);
  el('resume').emit('click'); advance(16);
  assert.equal(draws.at(-1).dt, .016);
  assert.equal(frames.size, 1);
});

test('uppercase and lowercase key events release the same steering input', async () => {
  const { window, control } = await session();
  for (const [down, up] of [['w', 'W'], ['W', 'w'], ['ArrowUp', 'ArrowUp']]) {
    window.emit('keydown', { key: down });
    assert.equal(control().y, 1);
    window.emit('keyup', { key: up });
    assert.equal(control().y, 0);
  }
});
