import * as THREE from 'three';

function clamp(v, lo, hi) {
  return Math.max(lo, Math.min(hi, v));
}

function lerp(a, b, t) {
  return a + (b - a) * t;
}

function smoothstep(edge0, edge1, x) {
  const t = clamp((x - edge0) / (edge1 - edge0), 0.0, 1.0);
  return t * t * (3.0 - 2.0 * t);
}

function posMod(a, m) {
  return ((a % m) + m) % m;
}

export const NUM_SET_WAVES = 5;

/**
 * Roaring Forty — The Catlins Coast, Southland NZ (46.6°S):
 * 100% unified Southern Ocean heightfield sculpted purely by ocean floor, wind & currents:
 * - Outer Submerged Basalt Bombora (dz ~ 26m) jacks the heavy Southern Ocean groundswell up into a steep wall
 * - Mid-Reef Sweeping Longshore Current Channel (dz ~ 95m) carries genuine lateral sweep speed down the point
 * - Fast Inside Bull-Kelp Reef Wall (dz ~ 135m..248m) reforms into a crisp, glassy carving runway
 * - Bit-for-bit parity with OCEAN_VERTEX_SHADER & OCEAN_FRAGMENT_SHADER
 */
export class WaveField {
  constructor(settings) {
    this.settings = settings;
    this.simTime = 8.6;

    this.baseWaveHeight = 3.10;
    this.waveSpeed = 6.20;
    this.setPeriod = 80.0;
    this.waveSpacing = 16.00;
    this.zSpawn = -88.0;
    this.zFadeOut = 380.0;

    this.reefOriginX = 24.0;
    this.reefOriginZ = -14.0;
    this.reefSlope = 0.67;

    // Raw Roaring Forties 3-component Southern Ocean cross-swell & wind-groomed corduroy
    this.swellAmp1 = 0.22;
    this.swellAmp2 = 0.13;
    this.swellAmp3 = 0.075;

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
    return this.settings && this.settings.getWaveSteepness ? this.settings.getWaveSteepness() : 1.16;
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

  _catlinsFloorState(z) {
    const dz = z - this.reefOriginZ;
    // 1. Outer submerged basalt bombora peak (jacks up heavy Southern Ocean swell)
    const bombora = Math.exp(-Math.pow((dz - 26.0) / 28.0, 2.0));
    // 2. Deeper mid-reef sweeping current channel (fast lateral current carry)
    const currentChannel = Math.exp(-Math.pow((dz - 98.0) / 32.0, 2.0));
    // 3. Shallow inside bull-kelp basalt reef wall (fast racing finish)
    const insideKelpWall = smoothstep(126.0, 174.0, dz);
    const bxPeel =
      (this.reefOriginX - 5.0) -
      dz / this.reefSlope +
      6.5 * bombora +
      9.0 * currentChannel -
      13.0 * insideKelpWall;
    return { dz, bombora, currentChannel, insideKelpWall, bxPeel };
  }

  /**
   * Catlins Southland basalt bombora -> current channel -> inside bull-kelp reef depth (meters).
   */
  sampleReefDepth(worldX, worldZ) {
    const bx = worldX * this.breakDirection;
    const { dz, bombora, currentChannel, insideKelpWall, bxPeel } = this._catlinsFloorState(worldZ);
    const across = bx - bxPeel;
    const shelfMask = smoothstep(-26.0, 11.0, across) * smoothstep(-28.0, 16.0, dz);
    const baseDepth = lerp(16.5, 1.55, shelfMask);
    return clamp(
      baseDepth - bombora * 0.35 * shelfMask + currentChannel * 2.6 * shelfMask - insideKelpWall * 0.25 * shelfMask,
      1.15,
      17.0
    );
  }

  evaluateRaw(worldX, worldZ, t = this.simTime) {
    const bdir = this.breakDirection;
    const bx = worldX * bdir;
    const effHeight = this.baseWaveHeight * this.heightScale;
    const steep = this.steepness;
    const sizeStretch = clamp(effHeight / 2.9, 0.78, 1.82);

    const ph1 = worldZ * 0.086 + bx * 0.024 - t * 0.80;
    const ph2 = worldZ * 0.158 - bx * 0.074 - t * 1.16;
    const ph3 = worldZ * 0.248 + bx * 0.122 + t * 1.46;
    let h =
      Math.sin(ph1) * this.swellAmp1 +
      Math.sin(ph2) * this.swellAmp2 +
      Math.sin(ph3) * this.swellAmp3;

    let foam = 0.0;
    let faceEnergy = 0.0;

    for (let i = 0; i < NUM_SET_WAVES; i++) {
      const age = posMod(t - i * this.waveSpacing, this.setPeriod);
      const zCrest = this.zSpawn + age * this.waveSpeed;

      const { dz, bombora, currentChannel, insideKelpWall, bxPeel } = this._catlinsFloorState(zCrest);

      const crestWobble =
        Math.sin(bx * 0.042 - t * 0.34 + i * 1.8) * 0.72 +
        Math.cos(bx * 0.095 + t * 0.26 - i * 1.1) * 0.34;
      const wrapOffset = clamp((bx - (bxPeel - 5.0)) * 0.046, -5.2, 5.2) + crestWobble;
      const localZCrest = zCrest - wrapOffset;
      const u = worldZ - localZCrest;

      const uScale = Math.max(sizeStretch, 1.0);
      if (u < -72.0 * uScale || u > 62.0 * uScale) continue;

      const entryEnv = smoothstep(this.zSpawn + 6.0, this.zSpawn + 24.0, zCrest);
      const exitEnv = 1.0 - smoothstep(this.zFadeOut - 14.0, this.zFadeOut, zCrest);
      const lifeEnv = entryEnv * exitEnv;
      if (lifeEnv <= 0.001) continue;

      const shoal = smoothstep(-34.0, 12.0, dz);
      const p = bx - bxPeel;
      const crestSpill = smoothstep(-2.6, 8.0, p) * shoal;
      const pocket = Math.exp(-Math.pow((p + 4.4) / (16.0 * sizeStretch), 2.0)) * shoal;
      const shoulderEnv = smoothstep(-138.0, -16.0, p);

      // Smooth bombora surge -> sweeping channel breather -> fluid inside kelp wall
      const floorMorph = 1.0 + 0.12 * bombora - 0.10 * currentChannel + 0.11 * insideKelpWall;
      const sectionPulse = (1.0 + 0.07 * Math.sin(bx * 0.082 - t * 0.50 + i * 2.1) * shoal) * floorMorph;
      let lineAmp = lerp(0.55, 1.0, shoulderEnv) * sectionPulse;
      lineAmp += 0.16 * pocket;
      lineAmp = lerp(lineAmp, 0.80, crestSpill * 0.60);
      const waveAmp = effHeight * lerp(0.50, 1.0, shoal) * lineAmp * lifeEnv;

      // Broad, silky liquid face profile (no sharp box crease!)
      const floorWidthScale = 1.0 - 0.08 * bombora + 0.18 * currentChannel - 0.09 * insideKelpWall;
      let wFront = (lerp(11.4, 7.6, shoal) * sizeStretch * floorWidthScale) / steep;
      wFront = lerp(wFront, (6.8 * sizeStretch * floorWidthScale) / steep, pocket * 0.50);
      const wBack = 16.4 * sizeStretch;
      const width = lerp(wBack, wFront, smoothstep(-6.5, 6.5, u));

      const crestBell = Math.exp(-Math.pow(u / width, 2.0));
      const troughDepth = 0.21 * clamp(steep, 0.94, 1.32) * (1.0 + 0.08 * bombora - 0.10 * currentChannel);
      const trough = -troughDepth * shoal * Math.exp(-Math.pow((u - 1.48 * wFront) / (1.05 * wFront), 2.0));
      const peakLift = (0.10 * steep) * pocket * Math.exp(-Math.pow((u - 0.30 * sizeStretch) / (2.7 * sizeStretch / steep), 2.0));
      const faceRib = Math.sin(bx * 0.19 - u * 0.30 + t * 1.24) * 0.052 * crestBell * shoal;

      h += waveAmp * (crestBell + trough + peakLift) + faceRib;

      const foamWidth = (1.40 * sizeStretch) / Math.sqrt(steep);
      const topBand = Math.exp(-Math.pow((u - 0.38 * sizeStretch / steep) / foamWidth, 2.0));
      const spillFoam = smoothstep(-5.0, 2.0, p) * (1.0 - smoothstep(14.0, 38.0, p)) * topBand * shoal * 0.86;
      const trailLace = crestSpill * Math.exp(-Math.pow((u - 1.08 * sizeStretch / steep) / (foamWidth * 1.28), 2.0)) * 0.44;
      foam = Math.max(foam, Math.max(spillFoam, trailLace) * lifeEnv);

      const onFrontFace = smoothstep(-1.1, 1.7, u) * (1.0 - smoothstep(wFront * 1.12, wFront * 1.90, u));
      const cleanFace = (1.0 - crestSpill * 0.14) * onFrontFace * shoal * lifeEnv * lineAmp;
      faceEnergy = Math.max(faceEnergy, cleanFace);
    }

    return {
      height: h,
      foam: clamp(foam, 0.0, 1.0),
      faceEnergy: clamp(faceEnergy, 0.0, 1.0),
      waterDepth: this.sampleReefDepth(worldX, worldZ),
    };
  }

  sampleHeight(worldX, worldZ, t = this.simTime) {
    return this.evaluateRaw(worldX, worldZ, t).height;
  }

  sampleFull(worldX, worldZ, t = this.simTime) {
    const center = this.evaluateRaw(worldX, worldZ, t);
    const eps = 0.45;
    const hx = this.evaluateRaw(worldX + eps, worldZ, t).height;
    const hz = this.evaluateRaw(worldX, worldZ + eps, t).height;
    const dhdx = (hx - center.height) / eps;
    const dhdz = (hz - center.height) / eps;
    const normal = new THREE.Vector3(-dhdx, 1.0, -dhdz).normalize();
    const bdir = this.breakDirection;

    // Genuine Southern Ocean longshore point current — surges through the mid-reef channel!
    const { currentChannel } = this._catlinsFloorState(worldZ);
    const longshoreCurrentX = -bdir * (0.45 + 1.35 * currentChannel);

    const waterVelocity = new THREE.Vector3(
      longshoreCurrentX - bdir * this.waveSpeed * 0.25 * center.faceEnergy,
      0.0,
      0.38 + this.waveSpeed * (0.48 * center.faceEnergy + 0.66 * center.foam)
    );
    return {
      height: center.height,
      normal,
      foam: center.foam,
      faceEnergy: center.faceEnergy,
      waterVelocity,
      waterDepth: center.waterDepth,
    };
  }

  getActivePeelPoints(t = this.simTime) {
    const bdir = this.breakDirection;
    const effHeight = this.baseWaveHeight * this.heightScale;
    const points = [];
    for (let i = 0; i < NUM_SET_WAVES; i++) {
      const age = posMod(t - i * this.waveSpacing, this.setPeriod);
      const zCrest = this.zSpawn + age * this.waveSpeed;
      if (zCrest < -30.0 || zCrest > this.zFadeOut - 8.0) continue;
      const { dz, bxPeel } = this._catlinsFloorState(zCrest);
      const shoal = smoothstep(-34.0, 12.0, dz);
      const exitEnv = 1.0 - smoothstep(this.zFadeOut - 14.0, this.zFadeOut, zCrest);
      const env = shoal * exitEnv;
      if (env > 0.14) {
        points.push({ x: bxPeel * bdir, z: zCrest, height: effHeight * env, env });
      }
    }
    return points;
  }

  getLineupSpawnPosition() {
    const wx = (this.reefOriginX - 10.0) * this.breakDirection;
    const wz = this.reefOriginZ - 4.0;
    const wy = this.sampleHeight(wx, wz, this.simTime);
    return new THREE.Vector3(wx, wy, wz);
  }

  getNextWaveEtaAtLineup() {
    const targetZ = -14.0;
    let bestEta = 99.0;
    for (let i = 0; i < NUM_SET_WAVES; i++) {
      const age = posMod(this.simTime - i * this.waveSpacing, this.setPeriod);
      const zCrest = this.zSpawn + age * this.waveSpeed;
      if (zCrest <= targetZ + 2.0) {
        const eta = (targetZ - zCrest) / this.waveSpeed;
        if (eta >= 0.0 && eta < bestEta) bestEta = eta;
      }
    }
    return bestEta > 90.0 ? 0.0 : bestEta;
  }
}
