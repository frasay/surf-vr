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
 * Slipstream — Two-Stage Dawn Sandbar Reform Bathymetry (zFadeOut = 236m):
 * - Outer Sandbar (dz < 65m): fast, glassy dawn wall over shallow golden sand
 * - Mid-Bay Gutter (dz ~ 92m): deeper sandy channel where the wave relaxes so you skim & drift across
 * - Inner Sandbank Reform (dz > 120m): shallow inside sandbank where the wave reforms clean & punchy!
 * Mirrored bit-for-bit in oceanMesh.js.
 */
export class WaveField {
  constructor(settings) {
    this.settings = settings;
    this.baseWaveHeight = 2.20;
    this.waveSpeed = 5.85;
    this.setPeriod = 74.0;
    this.waveSpacing = 18.50;
    this.zSpawn = -86.0;
    this.zFadeOut = 320.0;

    this.reefOriginX = 24.0;
    this.reefOriginZ = -14.0;
    this.reefSlope = 0.66;

    // Silky glassy dawn groundswell ripples
    this.swellAmp1 = 0.16;
    this.swellAmp2 = 0.09;
    this.swellAmp3 = 0.045;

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
    return this.settings && this.settings.getWaveSteepness ? this.settings.getWaveSteepness() : 1.08;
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

  _sandbarReformState(z) {
    const dz = z - this.reefOriginZ;
    const gutterDip = Math.exp(-Math.pow((dz - 92.0) / 30.0, 2.0));
    const innerReform = smoothstep(115.0, 155.0, dz);
    const bxPeel = (this.reefOriginX - 5.0) - dz / this.reefSlope + 6.0 * gutterDip - 9.0 * innerReform;
    return { dz, gutterDip, innerReform, bxPeel };
  }

  /**
   * Shallow two-stage sandbar depth (meters) — outer bar (~1.4m) -> deeper gutter (~3.6m) -> inner sandbank (~1.15m).
   */
  sampleReefDepth(worldX, worldZ) {
    const bx = worldX * this.breakDirection;
    const { dz, gutterDip, innerReform, bxPeel } = this._sandbarReformState(worldZ);
    const across = bx - bxPeel;
    const shelfMask = smoothstep(-28.0, 11.0, across) * smoothstep(-30.0, 18.0, dz);
    const baseDepth = lerp(11.5, 1.40, shelfMask);
    return clamp(baseDepth + gutterDip * 2.2 * shelfMask - innerReform * 0.25 * shelfMask, 1.10, 12.0);
  }

  evaluateRaw(worldX, worldZ, t = this.simTime) {
    const bdir = this.breakDirection;
    const bx = worldX * bdir;
    const effHeight = this.baseWaveHeight * this.heightScale;
    const steep = this.steepness;
    const sizeStretch = clamp(effHeight / 2.4, 0.78, 1.75);

    const ph1 = worldZ * 0.086 + bx * 0.018 - t * 0.74;
    const ph2 = worldZ * 0.155 - bx * 0.068 - t * 1.08;
    const ph3 = worldZ * 0.245 + bx * 0.115 + t * 1.36;
    let h =
      Math.sin(ph1) * this.swellAmp1 +
      Math.sin(ph2) * this.swellAmp2 +
      Math.sin(ph3) * this.swellAmp3;

    let foam = 0.0;
    let faceEnergy = 0.0;

    for (let i = 0; i < NUM_SET_WAVES; i++) {
      const age = posMod(t - i * this.waveSpacing, this.setPeriod);
      const zCrest = this.zSpawn + age * this.waveSpeed;

      const { dz, gutterDip, innerReform, bxPeel } = this._sandbarReformState(zCrest);

      const crestWobble = Math.sin(bx * 0.046 - t * 0.34 + i * 1.8) * 0.58;
      const wrapOffset = clamp((bx - (bxPeel - 5.0)) * 0.042, -4.6, 4.6) + crestWobble;
      const localZCrest = zCrest - wrapOffset;
      const u = worldZ - localZCrest;

      const uScale = Math.max(sizeStretch, 1.0);
      if (u < -66.0 * uScale || u > 56.0 * uScale) continue;

      const entryEnv = smoothstep(this.zSpawn + 6.0, this.zSpawn + 24.0, zCrest);
      const exitEnv = 1.0 - smoothstep(this.zFadeOut - 14.0, this.zFadeOut, zCrest);
      const lifeEnv = entryEnv * exitEnv;
      if (lifeEnv <= 0.001) continue;

      const shoal = smoothstep(-34.0, 12.0, dz);
      const p = bx - bxPeel;
      const crestSpill = smoothstep(-2.6, 7.8, p) * shoal;
      const pocket = Math.exp(-Math.pow((p + 4.4) / (15.0 * sizeStretch), 2.0)) * shoal;
      const shoulderEnv = smoothstep(-132.0, -16.0, p);

      // Two-stage sandbar reform: outer bar -> relaxed gutter -> punchy inner sandbank reform!
      const reformMorph = 1.0 - 0.15 * gutterDip + 0.16 * innerReform;
      const sectionPulse = (1.0 + 0.06 * Math.sin(bx * 0.082 - t * 0.50 + i * 2.1) * shoal) * reformMorph;
      let lineAmp = lerp(0.55, 1.0, shoulderEnv) * sectionPulse;
      lineAmp += 0.18 * pocket;
      lineAmp = lerp(lineAmp, 0.80, crestSpill * 0.60);
      const waveAmp = effHeight * lerp(0.50, 1.0, shoal) * lineAmp * lifeEnv;

      const widthScale = 1.0 + 0.24 * gutterDip - 0.12 * innerReform;
      let wFront = (lerp(9.8, 6.5, shoal) * sizeStretch * widthScale) / steep;
      wFront = lerp(wFront, (5.9 * sizeStretch * widthScale) / steep, pocket * 0.52);
      const wBack = 14.8 * sizeStretch;
      const width = lerp(wBack, wFront, smoothstep(-3.2, 3.2, u));

      const crestBell = Math.exp(-Math.pow(u / width, 2.0));
      const troughDepth = 0.20 * clamp(steep, 0.94, 1.35) * (1.0 - 0.15 * gutterDip + 0.12 * innerReform);
      const trough = -troughDepth * shoal * Math.exp(-Math.pow((u - 1.46 * wFront) / (0.94 * wFront), 2.0));
      const peakLift = (0.11 * steep) * pocket * Math.exp(-Math.pow((u - 0.24 * sizeStretch) / (2.1 * sizeStretch / steep), 2.0));
      const faceRib = Math.sin(bx * 0.19 - u * 0.30 + t * 1.15) * 0.032 * crestBell * shoal;

      h += waveAmp * (crestBell + trough + peakLift) + faceRib;

      const foamWidth = (1.38 * sizeStretch) / Math.sqrt(steep);
      const topBand = Math.exp(-Math.pow((u - 0.38 * sizeStretch / steep) / foamWidth, 2.0));
      const spillFoam = smoothstep(-5.0, 2.0, p) * (1.0 - smoothstep(14.0, 36.0, p)) * topBand * shoal * 0.84;
      const trailLace = crestSpill * Math.exp(-Math.pow((u - 1.08 * sizeStretch / steep) / (foamWidth * 1.26), 2.0)) * 0.42;
      foam = Math.max(foam, Math.max(spillFoam, trailLace) * lifeEnv);

      const onFrontFace = smoothstep(-1.1, 1.7, u) * (1.0 - smoothstep(wFront * 1.14, wFront * 1.92, u));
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

    const shorePush = center.foam * 2.8 + center.faceEnergy * 2.18 + Math.max(center.height, 0.0) * 0.44;
    const lateralPeelFlow = -this.breakDirection * center.faceEnergy * 1.18;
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
      const { bxPeel } = this._sandbarReformState(zCrest);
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
