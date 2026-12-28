import { BOARD_QUIVER, getBoardSpec } from './boardQuiver.js';
import { BREAKS, getBreakById, getInitialBreakId } from './breaks/registry.js';

export class GameSettings {
  constructor(initialBreakId = getInitialBreakId()) {
    const brk = getBreakById(initialBreakId);

    this.selectedBreakId = brk.id;
    this.wavePresetIndex = brk.defaultWavePresetIndex ?? 1;
    this.breakDirection = brk.defaultBreakDirection ?? 1.0;

    this.carveSensitivity = 1.0;
    this.horizonTiltFactor = 0.0; // Comfort default: horizon-locked
    this.soundEnabled = true;
    this.songEnabled = true;

    this.isVrActive = false;
    this.rideState = 'OUT BACK';
    this.boardSpeedMps = 0.0;
    this.currentRideTime = 0.0;
    this.currentRideDistance = 0.0;
    this.bestRideTime = 0.0;
    this.bestRideDistance = 0.0;
    this.topSpeedMps = 0.0;
    this.wavesCaught = 0;

    this.defaultBoardId = brk.defaultBoardId;
    this.selectedBoardId = brk.defaultBoardId;

    this._listeners = new Set();
    this._breakListeners = new Set();
  }

  onChange(fn) {
    this._listeners.add(fn);
  }

  onBreakChange(fn) {
    this._breakListeners.add(fn);
  }

  _emit() {
    for (const fn of this._listeners) fn(this);
  }

  _emitBreak() {
    const brk = this.getBreakSpec();
    for (const fn of this._breakListeners) fn(brk, this);
  }

  getBreakSpec() {
    return getBreakById(this.selectedBreakId);
  }

  getWavePresets() {
    return this.getBreakSpec().wavePresets;
  }

  setBreakById(breakId, { syncBoard = true } = {}) {
    const brk = getBreakById(breakId);
    if (brk.id === this.selectedBreakId) return false;
    this.selectedBreakId = brk.id;
    this.wavePresetIndex = brk.defaultWavePresetIndex ?? 1;
    this.breakDirection = brk.defaultBreakDirection ?? 1.0;
    this.defaultBoardId = brk.defaultBoardId;
    if (syncBoard) {
      this.selectedBoardId = brk.defaultBoardId;
    }
    this._emitBreak();
    this._emit();
    return true;
  }

  cycleBreak(dir = 1) {
    const idx = BREAKS.findIndex((b) => b.id === this.selectedBreakId);
    const nextIdx = (idx + dir + BREAKS.length) % BREAKS.length;
    this.setBreakById(BREAKS[nextIdx].id, { syncBoard: true });
    return BREAKS[nextIdx];
  }

  getWavePreset() {
    const presets = this.getWavePresets();
    return presets[this.wavePresetIndex] || presets[1] || presets[0];
  }

  getWaveHeightScale() {
    return this.getWavePreset().scale;
  }

  getWaveSteepnessScale() {
    return this.getWavePreset().steepness;
  }

  getWavePresetName() {
    return this.getWavePreset().name;
  }

  cycleWavePreset() {
    const presets = this.getWavePresets();
    this.wavePresetIndex = (this.wavePresetIndex + 1) % presets.length;
    this._emit();
  }

  toggleBreakDirection() {
    this.breakDirection = this.breakDirection > 0 ? -1.0 : 1.0;
    this._emit();
  }

  cycleCarveSensitivity() {
    const levels = [0.75, 1.0, 1.25, 1.5];
    const idx = levels.findIndex((v) => Math.abs(v - this.carveSensitivity) < 0.05);
    this.carveSensitivity = levels[(idx + 1) % levels.length];
    this._emit();
  }

  cycleHorizonTilt() {
    const levels = [0.0, 0.25, 0.5];
    const idx = levels.findIndex((v) => Math.abs(v - this.horizonTiltFactor) < 0.05);
    this.horizonTiltFactor = levels[(idx + 1) % levels.length];
    this._emit();
  }

  toggleSound() {
    this.soundEnabled = !this.soundEnabled;
    this._emit();
  }

  toggleSong() {
    this.songEnabled = !this.songEnabled;
    this._emit();
  }

  recordRideFinished() {
    if (this.currentRideTime > this.bestRideTime) this.bestRideTime = this.currentRideTime;
    if (this.currentRideDistance > this.bestRideDistance) this.bestRideDistance = this.currentRideDistance;
    this.currentRideTime = 0.0;
    this.currentRideDistance = 0.0;
  }

  getBoardSpec() {
    return getBoardSpec(this.selectedBoardId || this.defaultBoardId);
  }

  setBoardById(boardId) {
    if (!boardId || boardId === this.selectedBoardId) return;
    this.selectedBoardId = boardId;
    this._emit();
  }

  cycleBoard(dir = 1) {
    const idx = BOARD_QUIVER.findIndex((b) => b.id === this.selectedBoardId);
    const nextIdx = (idx + dir + BOARD_QUIVER.length) % BOARD_QUIVER.length;
    this.selectedBoardId = BOARD_QUIVER[nextIdx].id;
    this._emit();
    return BOARD_QUIVER[nextIdx];
  }
}
