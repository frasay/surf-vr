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
 * Glass Off — Fast, Glassy Tropical Reef Point-Break Simulation:
 * - Long, racy, walling coral-reef point break built for rail-to-rail twin-fin carving.
 * - Clean liquid-glass front wall (>= 75% foam-free) with a crisp curling lip along the peel line.
 * - Extended carving run down the reef pass (zFadeOut = 212m) before fading into calm lagoon water.
 * - Mirrors oceanMesh.js GLSL vertex shader bit-for-bit for exact CPU/GPU parity.
 */
export class WaveField {
  constructor(settings) {
    this.settings = settings;
    this.baseWaveHeight = 2.50;
    this.waveSpeed = 6.2;
    this.setPeriod = 83.0;
    this.waveSpacing = 16.60;
    this.zSpawn = -86.0;
    this.zFadeOut = 400.0;

    // Shallow coral reef point angling diagonally down the line
    this.reefOriginX = 24.0;
    this.reefOriginZ = -14.0;
    this.reefSlope = 0.62;

    // Very subtle glass-off background undulation (silky, never choppy)
    this.swellAmp1 = 0.16;
    this.swellAmp2 = 0.08;

    // First set wave arrives at the reef takeoff ~4.5s after launch
    this.simTime = 8.2;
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
   * Concave curving horseshoe coral reef contour (bx_peel as a function of z).
   * Bends progressively inward across the sunset bay — mirrored bit-for-bit in oceanMesh.js.
   */
  _horseshoePeelBx(z) {
    const dz = z - this.reefOriginZ;
    const dzNorm = clamp(dz / 185.0, 0.0, 1.3);
    return (this.reefOriginX - 5.0) - dz / this.reefSlope - 26.0 * dzNorm * dzNorm;
  }

  /**
   * Submerged curving horseshoe coral reef depth (meters) — mirrored in oceanMesh.js.
   */
  sampleReefDepth(worldX, worldZ) {
    const bx = worldX * this.breakDirection;
    const bxShelf = this._horseshoePeelBx(worldZ);
    const across = bx - bxShelf; // > 0 = shallower inner horseshoe reef, < 0 = deeper channel
    const shelfMask = smoothstep(-28.0, 12.0, across) * smoothstep(-32.0, 18.0, worldZ - this.reefOriginZ);
    return lerp(11.5, 1.25, shelfMask);
  }

  /**
   * Returns { height, foam, faceEnergy } matching evaluate_ocean_3d() in GLSL.
   */
  evaluateRaw(worldX, worldZ, t = this.simTime) {
    const bdir = this.breakDirection;
    const bx = worldX * bdir;
    const effHeight = this.baseWaveHeight * this.heightScale;
    const steep = this.steepness;
    const sizeStretch = clamp(effHeight / 2.6, 0.78, 1.75);

    // Silky glass-off groundswell ripples
    const ph1 = worldZ * 0.088 + bx * 0.018 - t * 0.78;
    const ph2 = worldZ * 0.160 - bx * 0.065 - t * 1.12;
    let h = Math.sin(ph1) * this.swellAmp1 + Math.sin(ph2) * this.swellAmp2;

    let foam = 0.0;
    let faceEnergy = 0.0;

    for (let i = 0; i < NUM_SET_WAVES; i++) {
      const age = posMod(t - i * this.waveSpacing, this.setPeriod);
      const zCrest = this.zSpawn + age * this.waveSpeed;

      const bxPeel = this._horseshoePeelBx(zCrest);
      const dzNorm = clamp((zCrest - this.reefOriginZ) / 185.0, 0.0, 1.3);
      // Concave horseshoe reef refraction: wave bends progressively around the sunset bay!
      const wrapOffset = clamp((bx - (bxPeel - 5.0)) * (0.044 + 0.032 * dzNorm), -6.5, 6.5);
      const localZCrest = zCrest - wrapOffset;
      const u = worldZ - localZCrest;

      const uScale = Math.max(sizeStretch, 1.0);
      if (u < -64.0 * uScale || u > 54.0 * uScale) continue;

      const entryEnv = smoothstep(this.zSpawn + 6.0, this.zSpawn + 24.0, zCrest);
      const exitEnv = 1.0 - smoothstep(this.zFadeOut - 14.0, this.zFadeOut, zCrest);
      const lifeEnv = entryEnv * exitEnv;
      if (lifeEnv <= 0.001) continue;

      const shoal = smoothstep(-34.0, 12.0, zCrest - this.reefOriginZ);

      const p = bx - bxPeel;
      const crestSpill = smoothstep(-2.8, 7.5, p) * shoal;
      // Crisp, racy carving pocket wrapping along the curving horseshoe lip
      const pocket = Math.exp(-Math.pow((p + 4.5) / (14.5 * sizeStretch), 2.0)) * shoal;
      const shoulderEnv = smoothstep(-125.0, -18.0, p);

      let lineAmp = lerp(0.52, 1.0, shoulderEnv);
      lineAmp += 0.23 * pocket;
      lineAmp = lerp(lineAmp, 0.80, crestSpill * 0.64);
      const waveAmp = effHeight * lerp(0.50, 1.0, shoal) * lineAmp * lifeEnv;

      // Snappier hollowed reef-scoop face wrapping along the curving horseshoe
      let wFront = (lerp(9.0, 5.6, shoal) * sizeStretch) / steep;
      wFront = lerp(wFront, (4.8 * sizeStretch) / steep, pocket * 0.64);
      const wBack = 14.2 * sizeStretch;
      const width = lerp(wBack, wFront, smoothstep(-3.0, 3.0, u));

      const crestBell = Math.exp(-Math.pow(u / width, 2.0));
      const troughDepth = (0.28 + 0.10 * pocket) * clamp(steep, 1.0, 1.35);
      const trough = -troughDepth * shoal * Math.exp(-Math.pow((u - 1.36 * wFront) / (0.86 * wFront), 2.0));
      const peakLift = (0.18 * steep) * pocket * Math.exp(-Math.pow((u - 0.18 * sizeStretch) / (1.85 * sizeStretch / steep), 2.0));

      h += waveAmp * (crestBell + trough + peakLift);

      // Crisp feathered offshore lip foam strictly along the upper crest
      const foamWidth = (1.32 * sizeStretch) / Math.sqrt(steep);
      const topBand = Math.exp(-Math.pow((u - 0.32 * sizeStretch / steep) / foamWidth, 2.0));
      const spillFoam = smoothstep(-5.0, 2.0, p) * (1.0 - smoothstep(13.0, 36.0, p)) * topBand * shoal * 0.86;
      const trailLace = crestSpill * Math.exp(-Math.pow((u - 1.05 * sizeStretch / steep) / (foamWidth * 1.24), 2.0)) * 0.42;
      foam = Math.max(foam, Math.max(spillFoam, trailLace) * lifeEnv);

      const onFrontFace = smoothstep(-1.0, 1.8, u) * (1.0 - smoothstep(wFront * 1.12, wFront * 1.88, u));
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

    const shorePush = center.foam * 2.9 + center.faceEnergy * 2.15 + Math.max(center.height, 0.0) * 0.45;
    const dzNorm = clamp((worldZ - this.reefOriginZ) / 185.0, 0.0, 1.3);
    const lateralPeelFlow = -this.breakDirection * center.faceEnergy * (1.25 + 0.35 * dzNorm);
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
      const bxPeel = this._horseshoePeelBx(zCrest);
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
