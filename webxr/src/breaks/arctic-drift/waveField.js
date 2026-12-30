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

const NUM_SET_WAVES = 4;

/**
 * Arctic Drift — Punchy Lofoten Norway Fjord Cobble Wedge WaveField:
 * - Deep North Atlantic fjord trough (15.5m) shelving sharply onto a dark granite-cobble wedge (1.30m)
 * - Cross-fjord refracted wedge boost near takeoff for a punchy, drivey 6'4" Bonzer 5-Fin entry
 * - Fast, crisp emerald-slate carving wall running 228m into the sheltered inner fjord
 * - Bit-for-bit parity with OCEAN_VERTEX_SHADER and OCEAN_FRAGMENT_SHADER
 */
export class WaveField {
  constructor(settings) {
    this.settings = settings;
    this.simTime = 8.6;

    this.baseWaveHeight = 2.60;
    this.waveSpeed = 6.05;
    this.setPeriod = 68.5;
    this.waveSpacing = 17.12;
    this.zSpawn = -86.0;
    this.zFadeOut = 300.0;

    this.reefOriginX = 22.0;
    this.reefOriginZ = -14.0;
    this.reefSlope = 0.68;

    // Crisp 3-component North Atlantic fjord cross-swell texture
    this.swellAmp1 = 0.20;
    this.swellAmp2 = 0.12;
    this.swellAmp3 = 0.065;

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
    return this.settings && this.settings.getWaveSteepness ? this.settings.getWaveSteepness() : 1.14;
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

  _fjordWedgeState(z) {
    const dz = z - this.reefOriginZ;
    // Punchy granite-cobble wedge peak near takeoff + subtle inner fjord bend
    const wedgePeak = Math.exp(-Math.pow((dz - 24.0) / 30.0, 2.0));
    const innerBend = smoothstep(80.0, 175.0, dz);
    const bxPeel = (this.reefOriginX - 5.0) - dz / this.reefSlope + 7.0 * wedgePeak - 10.0 * innerBend;
    return { dz, wedgePeak, innerBend, bxPeel };
  }

  /**
   * Arctic fjord granite-cobble shelf depth (meters):
   * Deep North Atlantic fjord trough (15.5m) shelving sharply onto a dark granite-cobble wedge (1.30m).
   */
  sampleReefDepth(worldX, worldZ) {
    const bx = worldX * this.breakDirection;
    const { dz, wedgePeak, bxPeel } = this._fjordWedgeState(worldZ);
    const across = bx - bxPeel;
    const shelfMask = smoothstep(-26.0, 10.0, across) * smoothstep(-28.0, 16.0, dz);
    const baseDepth = lerp(15.5, 1.55, shelfMask);
    return clamp(baseDepth - wedgePeak * 0.25 * shelfMask, 1.25, 16.0);
  }

  evaluateRaw(worldX, worldZ, t = this.simTime) {
    const bdir = this.breakDirection;
    const bx = worldX * bdir;
    const effHeight = this.baseWaveHeight * this.heightScale;
    const steep = this.steepness;
    const sizeStretch = clamp(effHeight / 2.6, 0.78, 1.78);

    const ph1 = worldZ * 0.092 + bx * 0.024 - t * 0.80;
    const ph2 = worldZ * 0.165 - bx * 0.072 - t * 1.16;
    const ph3 = worldZ * 0.252 + bx * 0.118 + t * 1.44;
    let h =
      Math.sin(ph1) * this.swellAmp1 +
      Math.sin(ph2) * this.swellAmp2 +
      Math.sin(ph3) * this.swellAmp3;

    let foam = 0.0;
    let faceEnergy = 0.0;

    for (let i = 0; i < NUM_SET_WAVES; i++) {
      const age = posMod(t - i * this.waveSpacing, this.setPeriod);
      const zCrest = this.zSpawn + age * this.waveSpeed;

      const { dz, wedgePeak, innerBend, bxPeel } = this._fjordWedgeState(zCrest);

      const crestWobble = Math.sin(bx * 0.050 - t * 0.38 + i * 1.8) * 0.64;
      const wrapOffset = clamp((bx - (bxPeel - 5.0)) * 0.044, -4.8, 4.8) + crestWobble;
      const localZCrest = zCrest - wrapOffset;
      const u = worldZ - localZCrest;

      const uScale = Math.max(sizeStretch, 1.0);
      if (u < -68.0 * uScale || u > 58.0 * uScale) continue;

      const entryEnv = smoothstep(this.zSpawn + 6.0, this.zSpawn + 24.0, zCrest);
      const exitEnv = 1.0 - smoothstep(this.zFadeOut - 14.0, this.zFadeOut, zCrest);
      const lifeEnv = entryEnv * exitEnv;
      if (lifeEnv <= 0.001) continue;

      const shoal = smoothstep(-34.0, 12.0, dz);
      const p = bx - bxPeel;
      const crestSpill = smoothstep(-2.6, 7.8, p) * shoal;
      const pocket = Math.exp(-Math.pow((p + 4.4) / (14.4 * sizeStretch), 2.0)) * shoal;
      const shoulderEnv = smoothstep(-134.0, -16.0, p);

      // Punchy fjord wedge amplification near takeoff + crisp inner fjord drive
      const wedgeMorph = 1.0 + 0.16 * wedgePeak + 0.08 * innerBend;
      const sectionPulse = (1.0 + 0.08 * Math.sin(bx * 0.090 - t * 0.56 + i * 2.1) * shoal) * wedgeMorph;
      let lineAmp = lerp(0.54, 1.0, shoulderEnv) * sectionPulse;
      lineAmp += 0.24 * pocket;
      lineAmp = lerp(lineAmp, 0.80, crestSpill * 0.62);
      const waveAmp = effHeight * lerp(0.50, 1.0, shoal) * lineAmp * lifeEnv;

      const wedgeWidthScale = 1.0 - 0.12 * wedgePeak - 0.06 * innerBend;
      let wFront = (lerp(9.0, 5.6, shoal) * sizeStretch * wedgeWidthScale) / steep;
      wFront = lerp(wFront, (4.8 * sizeStretch * wedgeWidthScale) / steep, pocket * 0.64);
      const wBack = 14.5 * sizeStretch;
      const width = lerp(wBack, wFront, smoothstep(-3.0, 3.0, u));

      const crestBell = Math.exp(-Math.pow(u / width, 2.0));
      const troughDepth = (0.28 + 0.10 * pocket) * clamp(steep, 0.96, 1.32) * (1.0 + 0.10 * wedgePeak);
      const trough = -troughDepth * shoal * Math.exp(-Math.pow((u - 1.36 * wFront) / (0.86 * wFront), 2.0));
      const peakLift = (0.18 * steep) * pocket * Math.exp(-Math.pow((u - 0.18 * sizeStretch) / (1.85 * sizeStretch / steep), 2.0));
      const faceRib = Math.sin(bx * 0.22 - u * 0.34 + t * 1.30) * 0.045 * crestBell * shoal;

      h += waveAmp * (crestBell + trough + peakLift) + faceRib;

      const foamWidth = (1.32 * sizeStretch) / Math.sqrt(steep);
      const topBand = Math.exp(-Math.pow((u - 0.32 * sizeStretch / steep) / foamWidth, 2.0));
      const spillFoam = smoothstep(-5.0, 2.0, p) * (1.0 - smoothstep(14.0, 36.0, p)) * topBand * shoal * 0.86;
      const trailLace = crestSpill * Math.exp(-Math.pow((u - 1.05 * sizeStretch / steep) / (foamWidth * 1.24), 2.0)) * 0.44;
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
    const waterVelocity = new THREE.Vector3(
      -bdir * this.waveSpeed * 0.24 * center.faceEnergy,
      0.0,
      0.35 + this.waveSpeed * (0.48 * center.faceEnergy + 0.65 * center.foam)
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
      const { dz, bxPeel } = this._fjordWedgeState(zCrest);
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
