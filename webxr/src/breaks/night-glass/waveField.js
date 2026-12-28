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
 * Night Glass — 280m Outer-Bay Moonlit Rolling Swell (zFadeOut = 280m):
 * - Massive, velvety, slow-rolling deep-water bay swells designed for effortless early-entry
 *   10'6" Skip Frye Glider sweeps under silver moonrise.
 * - Mirrored bit-for-bit in oceanMesh.js.
 */
export class WaveField {
  constructor(settings) {
    this.settings = settings;
    this.baseWaveHeight = 2.60;
    this.waveSpeed = 5.60;
    this.setPeriod = 72.0;
    this.waveSpacing = 14.8;
    this.zSpawn = -92.0;
    this.zFadeOut = 280.0; // Longest, most meditative outer-bay glider run in SURF VR!

    this.reefOriginX = 24.0;
    this.reefOriginZ = -16.0;
    this.reefSlope = 0.68;

    // Gentle, hypnotic deep-water twilight swells
    this.swellAmp1 = 0.18;
    this.swellAmp2 = 0.10;
    this.swellAmp3 = 0.045;

    this.simTime = 9.2;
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
    return this.settings && this.settings.getWaveSteepness ? this.settings.getWaveSteepness() : 1.04;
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

  sampleReefDepth(worldX, worldZ) {
    const bx = worldX * this.breakDirection;
    const bxShelf = (this.reefOriginX - 5.0) - (worldZ - this.reefOriginZ) / this.reefSlope;
    const across = bx - bxShelf;
    const shelfMask = smoothstep(-32.0, 14.0, across) * smoothstep(-34.0, 20.0, worldZ - this.reefOriginZ);
    return lerp(16.0, 2.6, shelfMask);
  }

  evaluateRaw(worldX, worldZ, t = this.simTime) {
    const bdir = this.breakDirection;
    const bx = worldX * bdir;
    const effHeight = this.baseWaveHeight * this.heightScale;
    const steep = this.steepness;
    const sizeStretch = clamp(effHeight / 2.6, 0.78, 1.80);

    const ph1 = worldZ * 0.082 + bx * 0.016 - t * 0.70;
    const ph2 = worldZ * 0.148 - bx * 0.062 - t * 1.02;
    const ph3 = worldZ * 0.230 + bx * 0.105 + t * 1.28;
    let h =
      Math.sin(ph1) * this.swellAmp1 +
      Math.sin(ph2) * this.swellAmp2 +
      Math.sin(ph3) * this.swellAmp3;

    let foam = 0.0;
    let faceEnergy = 0.0;

    for (let i = 0; i < NUM_SET_WAVES; i++) {
      const age = posMod(t - i * this.waveSpacing, this.setPeriod);
      const zCrest = this.zSpawn + age * this.waveSpeed;

      const bxPeel = (this.reefOriginX - 5.0) - (zCrest - this.reefOriginZ) / this.reefSlope;
      const crestWobble = Math.sin(bx * 0.042 - t * 0.30 + i * 1.8) * 0.60;
      const wrapOffset = clamp((bx - (bxPeel - 5.0)) * 0.040, -4.5, 4.5) + crestWobble;
      const localZCrest = zCrest - wrapOffset;
      const u = worldZ - localZCrest;

      if (u < -72.0 || u > 64.0) continue;

      const entryEnv = smoothstep(this.zSpawn + 6.0, this.zSpawn + 26.0, zCrest);
      const exitEnv = 1.0 - smoothstep(this.zFadeOut - 40.0, this.zFadeOut, zCrest);
      const lifeEnv = entryEnv * exitEnv;
      if (lifeEnv <= 0.001) continue;

      const shoal = smoothstep(-38.0, 12.0, zCrest - this.reefOriginZ);
      const p = bx - bxPeel;
      const crestSpill = smoothstep(-3.0, 8.2, p) * shoal;
      const pocket = Math.exp(-Math.pow((p + 5.0) / (16.5 * sizeStretch), 2.0)) * shoal;
      const shoulderEnv = smoothstep(-148.0, -18.0, p);

      const sectionPulse = 1.0 + 0.07 * Math.sin(bx * 0.075 - t * 0.45 + i * 2.1) * shoal;
      let lineAmp = lerp(0.56, 1.0, shoulderEnv) * sectionPulse;
      lineAmp += 0.16 * pocket;
      lineAmp = lerp(lineAmp, 0.84, crestSpill * 0.58);
      const waveAmp = effHeight * lerp(0.54, 1.0, shoal) * lineAmp * lifeEnv;

      // Wide, velvety rolling glider wall
      let wFront = (lerp(11.0, 7.4, shoal) * sizeStretch) / steep;
      wFront = lerp(wFront, (6.8 * sizeStretch) / steep, pocket * 0.48);
      const wBack = 16.2 * sizeStretch;
      const width = lerp(wBack, wFront, smoothstep(-3.6, 3.6, u));

      const crestBell = Math.exp(-Math.pow(u / width, 2.0));
      const troughDepth = 0.18 * clamp(steep, 0.92, 1.32);
      const trough = -troughDepth * shoal * Math.exp(-Math.pow((u - 1.50 * wFront) / (0.98 * wFront), 2.0));
      const peakLift = (0.09 * steep) * pocket * Math.exp(-Math.pow((u - 0.26 * sizeStretch) / (2.3 * sizeStretch / steep), 2.0));

      h += waveAmp * (crestBell + trough + peakLift);

      const foamWidth = (1.44 * sizeStretch) / Math.sqrt(steep);
      const topBand = Math.exp(-Math.pow((u - 0.40 * sizeStretch / steep) / foamWidth, 2.0));
      const spillFoam = smoothstep(-5.2, 2.2, p) * (1.0 - smoothstep(14.0, 38.0, p)) * topBand * shoal * 0.80;
      const trailLace = crestSpill * Math.exp(-Math.pow((u - 1.12 * sizeStretch / steep) / (foamWidth * 1.30), 2.0)) * 0.38;
      foam = Math.max(foam, Math.max(spillFoam, trailLace) * lifeEnv);

      const onFrontFace = smoothstep(-1.2, 1.9, u) * (1.0 - smoothstep(wFront * 1.16, wFront * 1.96, u));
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

    const shorePush = center.foam * 2.7 + center.faceEnergy * 2.10 + Math.max(center.height, 0.0) * 0.44;
    const lateralPeelFlow = -this.breakDirection * center.faceEnergy * 1.12;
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
      if (zCrest < this.reefOriginZ - 8.0 || zCrest > this.zFadeOut - 18.0) continue;
      const bxPeel = (this.reefOriginX - 5.0) - (zCrest - this.reefOriginZ) / this.reefSlope;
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
