import * as THREE from 'three';

export const NUM_SET_WAVES = 5;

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
 * Pacific Fog — Long-Period San Francisco Outer-Reef Groundswell Simulation:
 * - Rolling Pacific swells from 2.2m up to a steep 15m Freak Wave!
 * - 2.5x longer ride that smoothly dies out into calm open sea (pure player & the sea).
 * - Light top-down peeling foam strictly along the upper ~1/3 of the crest so >= 2/3 of the
 *   sweeping open face stays glassy and rideable.
 * - Mirrors oceanMesh.js GLSL vertex shader bit-for-bit for exact CPU/GPU parity.
 */
export class WaveField {
  constructor(settings) {
    this.settings = settings;
    this.baseWaveHeight = 2.85;
    this.waveSpeed = 5.6;
    this.setPeriod = 82.0;
    this.waveSpacing = 16.40;
    this.zSpawn = -92.0;
    this.zFadeOut = 340.0;

    this.reefOriginX = 22.0;
    this.reefOriginZ = -14.0;
    this.reefSlope = 0.74;

    this.swellAmp1 = 0.34;
    this.swellAmp2 = 0.18;

    // First big set wave arrives at the outer reef lineup ~5s after launch
    this.simTime = 9.0;
    this._uniforms = null;

    if (this.settings) {
      this.settings.onChange(() => this.pushUniforms());
    }
  }

  get breakDirection() {
    return this.settings ? this.settings.breakDirection : 1.0;
  }

  get heightScale() {
    return this.settings ? this.settings.getWaveHeightScale() : 1.20;
  }

  get steepness() {
    return this.settings && this.settings.getWaveSteepness ? this.settings.getWaveSteepness() : 1.0;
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
    this._uniforms.u_swell_amps.value.set(this.swellAmp1, this.swellAmp2);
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
   * Returns { height, foam, faceEnergy } matching evaluate_ocean_3d() in GLSL.
   */
  evaluateRaw(worldX, worldZ, t = this.simTime) {
    const bdir = this.breakDirection;
    const bx = worldX * bdir;
    const effHeight = this.baseWaveHeight * this.heightScale;
    const steep = this.steepness;
    // Scale wavelength & face width smoothly up with wave height (up to 15m Freak Wave!)
    const sizeStretch = clamp(effHeight / 3.2, 0.82, 2.35);

    const ph1 = worldZ * 0.095 + bx * 0.022 - t * 0.88;
    const ph2 = worldZ * 0.175 - bx * 0.078 - t * 1.28;
    let h = Math.sin(ph1) * this.swellAmp1 + Math.sin(ph2) * this.swellAmp2;

    let foam = 0.0;
    let faceEnergy = 0.0;

    for (let i = 0; i < NUM_SET_WAVES; i++) {
      const age = posMod(t - i * this.waveSpacing, this.setPeriod);
      const zCrest = this.zSpawn + age * this.waveSpeed;

      const wrapOffset = clamp((bx - (this.reefOriginX - 12.0)) * 0.038, -4.0, 4.0);
      const localZCrest = zCrest - wrapOffset;
      const u = worldZ - localZCrest;

      const uScale = Math.max(sizeStretch, 1.0);
      if (u < -72.0 * uScale || u > 62.0 * uScale) continue;

      const entryEnv = smoothstep(this.zSpawn + 6.0, this.zSpawn + 28.0, zCrest);
      const exitEnv = 1.0 - smoothstep(this.zFadeOut - 14.0, this.zFadeOut, zCrest);
      const lifeEnv = entryEnv * exitEnv;
      if (lifeEnv <= 0.001) continue;

      // Broad Pacific outer-reef peel that gently dies out into calm open sea
      const bxPeel = (this.reefOriginX - 6.0) - (zCrest - this.reefOriginZ) / this.reefSlope;
      const shoal = smoothstep(-40.0, 14.0, zCrest - this.reefOriginZ);

      const p = bx - bxPeel;
      const crestSpill = smoothstep(-3.5, 9.0, p) * shoal;
      const pocket = Math.exp(-Math.pow((p + 5.0) / (16.5 * sizeStretch), 2.0)) * shoal;
      const shoulderEnv = smoothstep(-135.0, -22.0, p);

      let lineAmp = lerp(0.56, 1.0, shoulderEnv);
      lineAmp += 0.14 * pocket;
      lineAmp = lerp(lineAmp, 0.85, crestSpill * 0.62);
      const waveAmp = effHeight * lerp(0.56, 1.0, shoal) * lineAmp * lifeEnv;

      // Higher steepness tightens front face width so 15m Freak Wave is dramatically steeper!
      let wFront = (lerp(10.4, 7.5, shoal) * sizeStretch) / steep;
      wFront = lerp(wFront, (7.0 * sizeStretch) / steep, pocket * 0.50);
      const wBack = 16.0 * sizeStretch;
      const width = lerp(wBack, wFront, smoothstep(-3.8, 3.8, u));

      const crestBell = Math.exp(-Math.pow(u / width, 2.0));
      const troughDepth = 0.18 * clamp(steep, 1.0, 1.45);
      const trough = -troughDepth * shoal * Math.exp(-Math.pow((u - 1.50 * wFront) / (0.98 * wFront), 2.0));
      const peakLift = (0.08 * steep) * pocket * Math.exp(-Math.pow((u - 0.28 * sizeStretch) / (2.5 * sizeStretch / steep), 2.0));

      h += waveAmp * (crestBell + trough + peakLift);

      // Light top-down spilling foam strictly along the upper ~1/3 of the crest;
      // lower 2/3+ of the face stays 100% clean Pacific emerald-slate wall!
      const foamWidth = (1.55 * sizeStretch) / Math.sqrt(steep);
      const topThirdBand = Math.exp(-Math.pow((u - 0.45 * sizeStretch / steep) / foamWidth, 2.0));
      const spillFoam = smoothstep(-6.0, 2.5, p) * (1.0 - smoothstep(14.0, 40.0, p)) * topThirdBand * shoal * 0.82;
      const trailLace = crestSpill * Math.exp(-Math.pow((u - 1.15 * sizeStretch / steep) / (foamWidth * 1.3), 2.0)) * 0.44;
      foam = Math.max(foam, Math.max(spillFoam, trailLace) * lifeEnv);

      const onFrontFace = smoothstep(-1.2, 2.0, u) * (1.0 - smoothstep(wFront * 1.15, wFront * 1.95, u));
      const cleanFace = (1.0 - crestSpill * 0.14) * onFrontFace * shoal * lifeEnv * lineAmp;
      faceEnergy = Math.max(faceEnergy, cleanFace);
    }

    return { height: h, foam: clamp(foam, 0.0, 1.0), faceEnergy: clamp(faceEnergy, 0.0, 1.0) };
  }

  sampleHeight(worldX, worldZ, t = this.simTime) {
    return this.evaluateRaw(worldX, worldZ, t).height;
  }

  /**
   * Shifting Ocean Beach outer sandbar & dark Northern California granite shelf (meters).
   * Mirrors sample_seabed_depth() in pacific-fog/oceanMesh.js bit-for-bit.
   */
  sampleReefDepth(worldX, worldZ) {
    const bx = worldX * this.breakDirection;
    const barCenterX = this.reefOriginX - 5.0 - (worldZ - this.reefOriginZ) / this.reefSlope;
    const dBar = bx - barCenterX;
    const outerBar = Math.exp(-Math.pow(dBar / 18.0, 2.0)) *
      smoothstep(this.reefOriginZ - 24.0, this.reefOriginZ + 12.0, worldZ) *
      (1.0 - smoothstep(this.zFadeOut - 14.0, this.zFadeOut, worldZ));
    const sandRip = 0.25 * Math.sin(worldX * 0.08 + worldZ * 0.06);
    const offshoreDrop = smoothstep(-28.0, -72.0, worldZ);
    const baseDepth = lerp(5.4, 15.5, offshoreDrop);
    return clamp(baseDepth - outerBar * 3.65 + sandRip, 1.55, 16.0);
  }

  /**
   * Golden Gate ebb-tide current flowing across the Ocean Beach outer sandbar.
   */
  sampleCurrent(worldX, worldZ) {
    const depth = this.sampleReefDepth(worldX, worldZ);
    const overBar = 1.0 - smoothstep(2.0, 7.5, depth);
    const activeZone = smoothstep(this.reefOriginZ - 24.0, this.reefOriginZ + 10.0, worldZ) *
      (1.0 - smoothstep(this.zFadeOut - 14.0, this.zFadeOut, worldZ));
    const vx = -this.breakDirection * (0.65 + overBar * 0.85) * activeZone;
    const vz = -0.42 * overBar * activeZone;
    return { vx, vz, depth };
  }

  sampleFull(worldX, worldZ, t = this.simTime) {
    const center = this.evaluateRaw(worldX, worldZ, t);
    const eps = 0.30;
    const hxp = this.evaluateRaw(worldX + eps, worldZ, t).height;
    const hxm = this.evaluateRaw(worldX - eps, worldZ, t).height;
    const hzp = this.evaluateRaw(worldX, worldZ + eps, t).height;
    const hzm = this.evaluateRaw(worldX, worldZ - eps, t).height;

    const dhDx = (hxp - hxm) / (2.0 * eps);
    const dhDz = (hzp - hzm) / (2.0 * eps);
    const normal = new THREE.Vector3(-dhDx, 1.0, -dhDz).normalize();

    const curr = this.sampleCurrent(worldX, worldZ);
    const shorePush = center.foam * 2.8 + center.faceEnergy * 1.9 + Math.max(center.height, 0.0) * 0.42 + curr.vz;
    const lateralPeelFlow = -this.breakDirection * center.faceEnergy * 0.90 + curr.vx;
    const waterVelocity = new THREE.Vector3(lateralPeelFlow, 0.0, shorePush);

    return {
      height: center.height,
      normal,
      waterVelocity,
      currentVx: curr.vx,
      currentVz: curr.vz,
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
      const bxPeel = (this.reefOriginX - 6.0) - (zCrest - this.reefOriginZ) / this.reefSlope;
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
    const wx = (this.reefOriginX - 11.0) * this.breakDirection;
    const wz = this.reefOriginZ - 4.0;
    const wy = this.sampleHeight(wx, wz, this.simTime);
    return new THREE.Vector3(wx, wy, wz);
  }
}
