import * as THREE from 'three';

export const NUM_SET_WAVES = 4;

function clamp(v, lo, hi) {
  return Math.max(lo, Math.min(hi, v));
}

function lerp(a, b, t) {
  return a + (b - a) * t;
}

function smoothstep(edge0, edge1, x) {
  if (edge1 === edge0) return x < edge0 ? 0.0 : 1.0;
  const t = clamp((x - edge0) / (edge1 - edge0), 0.0, 1.0);
  return t * t * (3.0 - 2.0 * t);
}

function posMod(a, m) {
  return ((a % m) + m) % m;
}

/**
 * Santa Ana — Rincon Point Three-Section Right-Hander Simulation (zFadeOut = 238m):
 * - Indicator -> Rivermouth -> The Cove tapering cobblestone point break groomed by warm
 *   offshore Santa Ana desert winds.
 * - Living 3-swell offshore Pacific corduroy + subtle three-section speed cadence mirrored
 *   bit-for-bit in GLSL.
 */
export class WaveField {
  constructor(settings) {
    this.settings = settings;
    this.baseWaveHeight = 2.80;
    this.waveSpeed = 6.15;
    this.setPeriod = 64.0;
    this.waveSpacing = 13.2;
    this.zSpawn = -88.0;
    this.zFadeOut = 238.0; // Full three-section Rincon point run!

    this.reefOriginX = 24.0;
    this.reefOriginZ = -14.0;
    this.reefSlope = 0.65;

    // Groomed offshore Santa Ana 3-swell Pacific corduroy
    this.swellAmp1 = 0.22;
    this.swellAmp2 = 0.13;
    this.swellAmp3 = 0.07;

    this.simTime = 8.6;
    this._uniforms = null;

    if (this.settings) {
      this.settings.onChange(() => this.pushUniforms());
    }
  }

  get breakDirection() {
    return this.settings ? this.settings.breakDirection : 1.0;
  }

  get heightScale() {
    return this.settings ? this.settings.getWaveHeightScale() : 1.00;
  }

  get steepness() {
    return this.settings && this.settings.getWaveSteepness ? this.settings.getWaveSteepness() : 1.12;
  }

  bindUniforms(uniforms) {
    this._uniforms = uniforms;
    this.pushUniforms();
  }

  pushUniforms() {
    if (!this._uniforms) return;
    this._uniforms.u_time.value = this.simTime;
    this._uniforms.u_break_dir.value = this.breakDirection;
    this._uniforms.u_base_height.value = this.baseWaveHeight * this.heightScale;
    this._uniforms.u_steepness.value = this.steepness;
    this._uniforms.u_wave_speed.value = this.waveSpeed;
    this._uniforms.u_set_period.value = this.setPeriod;
    this._uniforms.u_wave_spacing.value = this.waveSpacing;
    this._uniforms.u_z_spawn.value = this.zSpawn;
    this._uniforms.u_z_fade_out.value = this.zFadeOut;
    this._uniforms.u_reef_origin.value.set(this.reefOriginX, this.reefOriginZ);
    this._uniforms.u_reef_slope.value = this.reefSlope;
    this._uniforms.u_swell_amps.value.set(this.swellAmp1, this.swellAmp2, this.swellAmp3);
  }

  step(delta) {
    this.simTime += delta;
    if (this._uniforms) {
      this._uniforms.u_time.value = this.simTime;
    }
    if (this.settings) {
      this.settings.nextWaveEta = this.getNextWaveEtaAtLineup();
    }
  }

  /**
   * True 3-Section Stepped Rincon Point Bathymetry (mirrored bit-for-bit in oceanMesh.js):
   * - Indicator (dz < 60m): crisp, fast outer cobblestone point
   * - Rivermouth (dz ~ 96m): deeper, wider mid-bay bowl where the wave softens for cutbacks & pumping
   * - The Cove (dz > 130m): shallow wedging inside cobblestone wall that jacks back up for a fast finish
   */
  _rinconSectionState(z) {
    const dz = z - this.reefOriginZ;
    const rivermouthBowl = Math.exp(-Math.pow((dz - 96.0) / 34.0, 2.0));
    const coveWedge = smoothstep(118.0, 162.0, dz);
    const bxPeel = (this.reefOriginX - 5.0) - dz / this.reefSlope + 7.5 * rivermouthBowl - 11.0 * coveWedge;
    return { dz, rivermouthBowl, coveWedge, bxPeel };
  }

  /**
   * Rincon 3-section cobblestone & giant-kelp point shelf depth (meters) — mirrored in oceanMesh.js.
   */
  sampleReefDepth(worldX, worldZ) {
    const bx = worldX * this.breakDirection;
    const { dz, rivermouthBowl, coveWedge, bxPeel } = this._rinconSectionState(worldZ);
    const across = bx - bxPeel;
    const shelfMask = smoothstep(-28.0, 11.0, across) * smoothstep(-30.0, 18.0, dz);
    const baseDepth = lerp(13.5, 1.35, shelfMask);
    // Deeper cobblestone bowl at Rivermouth, shallower inside ledge at The Cove
    return clamp(baseDepth + rivermouthBowl * 2.4 * shelfMask - coveWedge * 0.25 * shelfMask, 1.10, 14.0);
  }

  /**
   * Returns { height, foam, faceEnergy } matching evaluate_ocean_3d() in GLSL bit-for-bit.
   */
  evaluateRaw(worldX, worldZ, t = this.simTime) {
    const bdir = this.breakDirection;
    const bx = worldX * bdir;
    const effHeight = this.baseWaveHeight * this.heightScale;
    const steep = this.steepness;
    const sizeStretch = clamp(effHeight / 2.6, 0.78, 1.75);

    const ph1 = worldZ * 0.090 + bx * 0.022 - t * 0.80;
    const ph2 = worldZ * 0.162 - bx * 0.078 - t * 1.18;
    const ph3 = worldZ * 0.260 + bx * 0.125 + t * 1.46;
    let h =
      Math.sin(ph1) * this.swellAmp1 +
      Math.sin(ph2) * this.swellAmp2 +
      Math.sin(ph3) * this.swellAmp3;

    let foam = 0.0;
    let faceEnergy = 0.0;

    for (let i = 0; i < NUM_SET_WAVES; i++) {
      const age = posMod(t - i * this.waveSpacing, this.setPeriod);
      const zCrest = this.zSpawn + age * this.waveSpeed;

      const { dz, rivermouthBowl, coveWedge, bxPeel } = this._rinconSectionState(zCrest);

      const crestWobble = Math.sin(bx * 0.050 - t * 0.38 + i * 1.8) * 0.68;
      const wrapOffset = clamp((bx - (bxPeel - 5.0)) * 0.044, -4.8, 4.8) + crestWobble;
      const localZCrest = zCrest - wrapOffset;
      const u = worldZ - localZCrest;

      if (u < -68.0 || u > 58.0) continue;

      const entryEnv = smoothstep(this.zSpawn + 6.0, this.zSpawn + 24.0, zCrest);
      const exitEnv = 1.0 - smoothstep(this.zFadeOut - 34.0, this.zFadeOut, zCrest);
      const lifeEnv = entryEnv * exitEnv;
      if (lifeEnv <= 0.001) continue;

      const shoal = smoothstep(-34.0, 12.0, dz);

      const p = bx - bxPeel;
      const crestSpill = smoothstep(-2.6, 7.8, p) * shoal;
      const pocket = Math.exp(-Math.pow((p + 4.4) / (14.6 * sizeStretch), 2.0)) * shoal;
      const shoulderEnv = smoothstep(-134.0, -16.0, p);

      // True 3-section Rincon energy profile: Indicator -> softer Rivermouth bowl -> wedging Cove finish
      const sectionMorph = 1.0 - 0.13 * rivermouthBowl + 0.15 * coveWedge;
      const sectionPulse = (1.0 + 0.08 * Math.sin(bx * 0.092 - t * 0.58 + i * 2.1) * shoal) * sectionMorph;
      let lineAmp = lerp(0.54, 1.0, shoulderEnv) * sectionPulse;
      lineAmp += 0.19 * pocket;
      lineAmp = lerp(lineAmp, 0.80, crestSpill * 0.62);
      const waveAmp = effHeight * lerp(0.50, 1.0, shoal) * lineAmp * lifeEnv;

      // Rivermouth opens wider for cutbacks; The Cove steepens & wedges tightly!
      const sectionWidthScale = 1.0 + 0.22 * rivermouthBowl - 0.12 * coveWedge;
      let wFront = (lerp(9.6, 6.3, shoal) * sizeStretch * sectionWidthScale) / steep;
      wFront = lerp(wFront, (5.7 * sizeStretch * sectionWidthScale) / steep, pocket * 0.54);
      const wBack = 14.8 * sizeStretch;
      const width = lerp(wBack, wFront, smoothstep(-3.2, 3.2, u));

      const crestBell = Math.exp(-Math.pow(u / width, 2.0));
      const troughDepth = 0.22 * clamp(steep, 0.96, 1.38) * (1.0 - 0.15 * rivermouthBowl + 0.12 * coveWedge);
      const trough = -troughDepth * shoal * Math.exp(-Math.pow((u - 1.46 * wFront) / (0.94 * wFront), 2.0));
      const peakLift = (0.12 * steep) * pocket * Math.exp(-Math.pow((u - 0.24 * sizeStretch) / (2.1 * sizeStretch / steep), 2.0));
      const faceRib = Math.sin(bx * 0.22 - u * 0.34 + t * 1.30) * 0.045 * crestBell * shoal;

      h += waveAmp * (crestBell + trough + peakLift) + faceRib;

      const foamWidth = (1.38 * sizeStretch) / Math.sqrt(steep);
      const topBand = Math.exp(-Math.pow((u - 0.38 * sizeStretch / steep) / foamWidth, 2.0));
      const spillFoam = smoothstep(-5.0, 2.0, p) * (1.0 - smoothstep(14.0, 36.0, p)) * topBand * shoal * 0.86;
      const trailLace = crestSpill * Math.exp(-Math.pow((u - 1.08 * sizeStretch / steep) / (foamWidth * 1.26), 2.0)) * 0.44;
      foam = Math.max(foam, Math.max(spillFoam, trailLace) * lifeEnv);

      const onFrontFace = smoothstep(-1.1, 1.7, u) * (1.0 - smoothstep(wFront * 1.12, wFront * 1.90, u));
      const cleanFace = (1.0 - crestSpill * 0.14) * onFrontFace * shoal * lifeEnv * lineAmp;
      faceEnergy = Math.max(faceEnergy, cleanFace);
    }

    return { height: h, foam: clamp(foam, 0.0, 1.0), faceEnergy: clamp(faceEnergy, 0.0, 1.0) };
  }

  sampleHeight(worldX, worldZ, t = this.simTime) {
    return this.evaluateRaw(worldX, worldZ, t).height;
  }

  sampleFull(worldX, worldZ, t = this.simTime) {
    const center = this.evaluateRaw(worldX, worldZ, t);
    const eps = 0.28;
    const hxp = this.evaluateRaw(worldX + eps, worldZ, t).height;
    const hxm = this.evaluateRaw(worldX - eps, worldZ, t).height;
    const hzp = this.evaluateRaw(worldX, worldZ + eps, t).height;
    const hzm = this.evaluateRaw(worldX, worldZ - eps, t).height;

    const dhDx = (hxp - hxm) / (2.0 * eps);
    const dhDz = (hzp - hzm) / (2.0 * eps);
    const normal = new THREE.Vector3(-dhDx, 1.0, -dhDz).normalize();

    const shorePush = center.foam * 2.9 + center.faceEnergy * 2.25 + Math.max(center.height, 0.0) * 0.46;
    const lateralPeelFlow = -this.breakDirection * center.faceEnergy * 1.22;
    const waterVelocity = new THREE.Vector3(lateralPeelFlow, 0.0, shorePush);

    return {
      height: center.height,
      normal,
      waterVelocity,
      foam: center.foam,
      faceEnergy: center.faceEnergy,
    };
  }

  getActivePeelPoints(t = this.simTime) {
    const pts = [];
    for (let i = 0; i < NUM_SET_WAVES; i++) {
      const age = posMod(t - i * this.waveSpacing, this.setPeriod);
      const zCrest = this.zSpawn + age * this.waveSpeed;
      if (zCrest < this.reefOriginZ - 8.0 || zCrest > this.zFadeOut - 16.0) continue;
      const { bxPeel } = this._rinconSectionState(zCrest);
      const wx = bxPeel * this.breakDirection;
      const wy = this.sampleHeight(wx, zCrest, t);
      pts.push(new THREE.Vector3(wx, wy, zCrest));
    }
    return pts;
  }

  getActiveBarrels() {
    return [];
  }

  sampleBarrelState() {
    return { inBarrel: false, barrelDepth: 0.0, zCrest: 0.0, inCurtain: false };
  }

  getNextWaveEtaAtLineup() {
    let bestEta = this.setPeriod;
    const targetAge = (this.reefOriginZ - this.zSpawn) / this.waveSpeed;
    for (let i = 0; i < NUM_SET_WAVES; i++) {
      const age = posMod(this.simTime - i * this.waveSpacing, this.setPeriod);
      const deltaAge = posMod(targetAge - age, this.setPeriod);
      if (deltaAge < bestEta) bestEta = deltaAge;
    }
    return bestEta;
  }

  getLineupSpawnPosition() {
    const wx = (this.reefOriginX - 10.0) * this.breakDirection;
    const wz = this.reefOriginZ - 4.0;
    const wy = this.sampleHeight(wx, wz, this.simTime);
    return new THREE.Vector3(wx, wy, wz);
  }
}
