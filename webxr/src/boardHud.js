import * as THREE from 'three';

const MENU_ITEMS = 9;

/**
 * Diegetic 3D board-nose HUD & in-VR Settings Menu for the SURF VR Anthology:
 * - Real-time Arms-vs-Horizon Balance Bar + [STALL] / [TRIM] / [SWEEP+] indicator
 * - Live in-VR Break Switcher (all 10 breaks) + 10-Board Quiver + Swell + Audio toggles
 */
export class BoardHud {
  constructor(supBoard, settings) {
    this.supBoard = supBoard;
    this.settings = settings;
    this.group = new THREE.Group();

    this.menuOpen = false;
    this.selectedIndex = 0;
    this._toastTimer = 0.0;
    this._hudRedrawAccum = 0.0;

    this._buildBoardPanel();
    this._buildToastPanel();
    this._buildMenuPanel();

    if (this.settings) {
      this.settings.onChange(() => this._redrawMenu());
    }
  }

  _buildBoardPanel() {
    this._hudCanvas = document.createElement('canvas');
    this._hudCanvas.width = 512;
    this._hudCanvas.height = 186;
    this._hudCtx = this._hudCanvas.getContext('2d');
    this._hudTex = new THREE.CanvasTexture(this._hudCanvas);

    const mesh = new THREE.Mesh(
      new THREE.PlaneGeometry(0.68, 0.25),
      new THREE.MeshBasicMaterial({ map: this._hudTex, transparent: true, depthWrite: false })
    );
    mesh.rotation.x = THREE.MathUtils.degToRad(-52);
    this.group.add(mesh);
  }

  _buildToastPanel() {
    this._toastCanvas = document.createElement('canvas');
    this._toastCanvas.width = 700;
    this._toastCanvas.height = 96;
    this._toastCtx = this._toastCanvas.getContext('2d');
    this._toastTex = new THREE.CanvasTexture(this._toastCanvas);

    this._toastMesh = new THREE.Mesh(
      new THREE.PlaneGeometry(1.24, 0.18),
      new THREE.MeshBasicMaterial({ map: this._toastTex, transparent: true, depthWrite: false })
    );
    this._toastMesh.position.set(0, 0.85, -0.35);
    this._toastMesh.visible = false;
    this.group.add(this._toastMesh);
  }

  _buildMenuPanel() {
    this._menuCanvas = document.createElement('canvas');
    this._menuCanvas.width = 660;
    this._menuCanvas.height = 448;
    this._menuCtx = this._menuCanvas.getContext('2d');
    this._menuTex = new THREE.CanvasTexture(this._menuCanvas);

    this._menuMesh = new THREE.Mesh(
      new THREE.PlaneGeometry(1.12, 0.76),
      new THREE.MeshBasicMaterial({ map: this._menuTex, transparent: true, depthWrite: false })
    );
    this._menuMesh.position.set(0, 1.08, -0.55);
    this._menuMesh.visible = false;
    this.group.add(this._menuMesh);
    this._redrawMenu();
  }

  showToast(msg, duration = 2.6) {
    const ctx = this._toastCtx;
    ctx.clearRect(0, 0, 700, 96);
    ctx.fillStyle = 'rgba(245, 235, 214, 0.95)';
    ctx.strokeStyle = '#2b1d12';
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.roundRect(10, 10, 680, 76, 12);
    ctx.fill();
    ctx.stroke();

    ctx.font = 'bold 24px monospace';
    ctx.fillStyle = '#2b1d12';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(msg, 350, 48);
    this._toastTex.needsUpdate = true;

    this._toastMesh.visible = true;
    this._toastTimer = duration;
  }

  toggleMenu() {
    this.menuOpen = !this.menuOpen;
    this._menuMesh.visible = this.menuOpen;
    this._redrawMenu();
  }

  moveSelection(deltaIdx) {
    this.selectedIndex = ((this.selectedIndex + deltaIdx) % MENU_ITEMS + MENU_ITEMS) % MENU_ITEMS;
    this._redrawMenu();
  }

  activateSelectedOption() {
    if (!this.settings) return;
    switch (this.selectedIndex) {
      case 0: if (this.settings.cycleBreak) this.settings.cycleBreak(1); break;
      case 1: if (this.settings.cycleBoard) this.settings.cycleBoard(1); break;
      case 2: this.settings.cycleWavePreset(); break;
      case 3: this.settings.toggleBreakDirection(); break;
      case 4: this.settings.cycleCarveSensitivity(); break;
      case 5: this.settings.cycleHorizonTilt(); break;
      case 6: this.settings.toggleSong(); break;
      case 7: this.settings.toggleSound(); break;
      case 8: this.toggleMenu(); break;
    }
    this._redrawMenu();
  }

  _redrawMenu() {
    if (!this._menuCtx || !this.settings) return;
    const ctx = this._menuCtx;
    const brk = this.settings.getBreakSpec ? this.settings.getBreakSpec() : { name: 'SURF VR', colors: { primary: '#d94e1f', secondary: '#1c6e73' } };
    const primary = (brk.colors && brk.colors.primary) || '#d94e1f';
    const secondary = (brk.colors && brk.colors.secondary) || '#1c6e73';

    ctx.clearRect(0, 0, 660, 448);
    ctx.fillStyle = 'rgba(245, 235, 214, 0.96)';
    ctx.strokeStyle = '#1f1510';
    ctx.lineWidth = 5;
    ctx.beginPath();
    ctx.roundRect(8, 8, 644, 432, 14);
    ctx.fill();
    ctx.stroke();

    ctx.fillStyle = primary;
    ctx.font = 'bold 23px monospace';
    ctx.textAlign = 'center';
    ctx.fillText(`SURF VR · ${brk.name.toUpperCase()} — SETTINGS`, 330, 42);

    const breakStr = this.settings.breakDirection > 0 ? 'Right-Hander' : 'Left-Hander';
    const carveStr = `${Math.round(this.settings.carveSensitivity * 100)}%`;
    const tiltStr = this.settings.horizonTiltFactor < 0.05 ? 'Locked 0% (Comfort)' : `${Math.round(this.settings.horizonTiltFactor * 100)}%`;
    const songStr = this.settings.songEnabled ? `ON (${brk.name})` : 'OFF';
    const soundStr = this.settings.soundEnabled ? 'ON' : 'OFF (Muted)';

    const rows = [
      `Break Location: ${brk.name}`,
      `Board Quiver:   ${this.settings.getBoardSpec ? this.settings.getBoardSpec().shortName : 'Default'}`,
      `Wave Swell:     ${this.settings.getWavePresetName()}`,
      `Peel Direction: ${breakStr}`,
      `Arm Carve Sens: ${carveStr}`,
      `Horizon Tilt:   ${tiltStr}`,
      `Soundtrack:     ${songStr}`,
      `Master Sound:   ${soundStr}`,
      'Close Menu',
    ];

    ctx.textAlign = 'left';
    ctx.font = 'bold 19px monospace';
    rows.forEach((row, idx) => {
      const y = 80 + idx * 36;
      if (idx === this.selectedIndex) {
        ctx.fillStyle = secondary;
        ctx.fillRect(34, y - 24, 592, 33);
        ctx.fillStyle = '#faf3e2';
        ctx.fillText(`> ${row}`, 48, y);
      } else {
        ctx.fillStyle = '#242d33';
        ctx.fillText(`  ${row}`, 48, y);
      }
    });

    ctx.textAlign = 'center';
    ctx.font = '14px monospace';
    ctx.fillStyle = '#5f4b3b';
    ctx.fillText('Stick: Select | A/X: Change | Keys: B Break, 1 Swell, J Song', 330, 422);
    this._menuTex.needsUpdate = true;
  }

  _redrawBoardHud() {
    if (!this._hudCtx || !this.settings || !this.supBoard) return;
    const ctx = this._hudCtx;
    const brk = this.settings.getBreakSpec ? this.settings.getBreakSpec() : { name: 'SURF VR', colors: { primary: '#d94e1f', secondary: '#1c6e73' } };
    const primary = (brk.colors && brk.colors.primary) || '#d94e1f';
    const secondary = (brk.colors && brk.colors.secondary) || '#1c6e73';

    ctx.clearRect(0, 0, 512, 186);
    ctx.fillStyle = 'rgba(250, 243, 226, 0.94)';
    ctx.strokeStyle = secondary;
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.roundRect(6, 6, 500, 174, 12);
    ctx.fill();
    ctx.stroke();

    const kmh = (this.settings.boardSpeedMps * 3.6).toFixed(1);
    const stallTrimTag = this.supBoard.stallInput > 0.15
      ? ' [STALL]'
      : (this.supBoard.trimInput > 0.15
        ? ' [TRIM]'
        : (this.supBoard.pumpBoost > 0.35 ? ' [PUMP+]' : ''));

    ctx.textAlign = 'center';
    ctx.font = 'bold 26px monospace';
    ctx.fillStyle = (this.settings.rideState === 'CHARGING!' || this.settings.rideState === 'CARVING') ? primary : secondary;
    ctx.fillText(`${this.settings.rideState}   ${kmh} km/h${stallTrimTag}`, 256, 42);

    const cx = 256;
    const cy = 84;
    const barHalf = 110;
    ctx.strokeStyle = 'rgba(15, 51, 68, 0.30)';
    ctx.lineWidth = 2;
    ctx.setLineDash([6, 6]);
    ctx.beginPath();
    ctx.moveTo(cx - barHalf - 16, cy);
    ctx.lineTo(cx + barHalf + 16, cy);
    ctx.stroke();
    ctx.setLineDash([]);

    const angle = this.supBoard.armCarveInput * 0.34;
    const dx = Math.cos(angle) * barHalf;
    const dy = Math.sin(angle) * barHalf;
    ctx.strokeStyle = primary;
    ctx.lineWidth = 6;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(cx - dx, cy - dy);
    ctx.lineTo(cx + dx, cy + dy);
    ctx.stroke();

    ctx.fillStyle = secondary;
    ctx.beginPath();
    ctx.arc(cx - dx, cy - dy, 7, 0, Math.PI * 2);
    ctx.arc(cx + dx, cy + dy, 7, 0, Math.PI * 2);
    ctx.fill();

    ctx.font = '18px monospace';
    ctx.fillStyle = '#242d33';
    const distM = Math.round(this.settings.currentRideDistance);
    const bestM = Math.round(this.settings.bestRideDistance);
    ctx.fillText(
      `Ride: ${this.settings.currentRideTime.toFixed(1)}s (${distM}m) | Best: ${bestM}m`,
      256,
      132
    );

    ctx.font = '14px monospace';
    ctx.fillStyle = '#4a5a6a';
    const boardShort = this.settings.getBoardSpec ? this.settings.getBoardSpec().shortName : 'Board';
    ctx.fillText(`${brk.name} | ${this.settings.getWavePresetName()} | ${boardShort}`, 256, 162);
    this._hudTex.needsUpdate = true;
  }

  update(delta) {
    if (!this.supBoard) return;
    const qYaw = new THREE.Quaternion().setFromAxisAngle(new THREE.Vector3(0, 1, 0), this.supBoard.yaw);
    const noseZ = (this.settings && this.settings.getBoardSpec) ? this.settings.getBoardSpec().hudOffsetZ : -0.84;
    const offset = new THREE.Vector3(0, 0.22, noseZ).applyQuaternion(qYaw);
    this.group.position.copy(this.supBoard.position).add(offset);
    this.group.quaternion.copy(qYaw);

    if (this._toastTimer > 0.0) {
      this._toastTimer -= delta;
      if (this._toastTimer <= 0.0) this._toastMesh.visible = false;
    }

    this._hudRedrawAccum += delta;
    if (this._hudRedrawAccum >= 0.08) {
      this._hudRedrawAccum = 0.0;
      this._redrawBoardHud();
    }
  }
}
