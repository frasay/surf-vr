import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { BREAKS } from '../src/breaks/registry.js';
import { GameSettings } from '../src/gameSettings.js';
import { SupBoard } from '../src/supBoard.js';
import { BOARD_QUIVER } from '../src/boardQuiver.js';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const publicDir = path.resolve(__dirname, '../public');

assert.equal(BREAKS.length, 12, 'Expected 12 breaks in anthology registry');
assert.equal(BOARD_QUIVER.length, 12, 'Expected 12 boards in quiver');
assert.ok(fs.existsSync(path.join(publicDir, 'ocean-normal.png')), 'Missing shared ocean-normal.png');

const settings = new GameSettings('glass-off');
const board = new SupBoard(null, null, settings);

for (const brk of BREAKS) {
  settings.setBreakById(brk.id, { syncBoard: true });
  if (brk.trackUrl) {
    const trackFile = path.join(publicDir, brk.trackUrl.replace(/^\.\//, ''));
    assert.ok(fs.existsSync(trackFile), `Missing track ${trackFile}`);
    assert.ok(fs.statSync(trackFile).size > 500_000, `Track too small: ${brk.trackUrl}`);
  }

  const mod = await brk.load();
  assert.ok(mod.WaveField && mod.OceanMesh && mod.CoastalEnvironment, `Missing exports in ${brk.id}`);

  const wf = new mod.WaveField(settings);
  const spawn = wf.getLineupSpawnPosition();
  assert.ok(Number.isFinite(spawn.x) && Number.isFinite(spawn.y) && Number.isFinite(spawn.z), `Invalid spawn in ${brk.id}`);

  const sample = wf.sampleFull(spawn.x, spawn.z);
  assert.ok(Number.isFinite(sample.height) && Number.isFinite(sample.normal.y), `Invalid sample in ${brk.id}`);

  board.setWorld(wf, null);
  let maxSpeed = 0;
  for (let i = 0; i < 360; i++) {
    wf.step(1 / 72);
    board.step(1 / 72);
    maxSpeed = Math.max(maxSpeed, board.velocity.length());
  }
  assert.ok(maxSpeed > 4.0, `${brk.id} board failed to catch wave (maxSpeed=${maxSpeed.toFixed(2)})`);
  console.log(`PASS [${brk.id.padEnd(13)}] board=${settings.getBoardSpec().id.padEnd(10)} maxSpeed=${maxSpeed.toFixed(2)} m/s`);
}

// Verify live quiver hot-swap across all 12 boards
for (const spec of BOARD_QUIVER) {
  settings.setBoardById(spec.id);
  assert.equal(settings.getBoardSpec().id, spec.id);
}
console.log('PASS [quiver       ] All 12 boards hot-swapped cleanly');
console.log('ALL SURF VR ANTHOLOGY TESTS PASSED (12/12 BREAKS + 12/12 BOARDS)');
