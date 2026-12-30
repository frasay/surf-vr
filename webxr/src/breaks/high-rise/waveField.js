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
 * Offshore — Living 3-Swell Uneven Offshore Point-Break Simulation:
 * - Fast, racy coastal headland point break groomed by crisp offshore winds.
 * - Organic uneven ocean surface: 3 non-harmonic directional cross-swells + moving diagonal
 *   face ribs + breathing along-crest speed sections so the board physically pitches & rolls
 *   over real 3D ocean texture (mirrored bit-for-bit in oceanMesh.js GLSL vertex shader!).
 */
export class WaveField {
  constructor(settings) {
    this.settings = settings;
    this.baseWaveHeight = 2.60;
    this.waveSpeed = 6.3;
    this.setPeriod = 72.0;
    this.waveSpacing = 14.40;
    this.zSpawn = -86.0;
    this.zFadeOut = 340.0;

    this.reefOriginX = 24.0;
    this.reefOriginZ = -14.0;
    this.reefSlope = 0.64;

    // Rich 3-component non-harmonic cross-swell & offshore face-rib amplitudes
    this.swellAmp1 = 0.24; // Primary groundswell lump
    this.swellAmp2 = 0.15; // Diagonal cross-swell undulation
    this.swellAmp3 = 0.085; // Fast offshore wind-rib / speed-bump texture

    // First set wave arrives ~4.2s after launch
    this.simTime = 8.4;
    this._uniforms = null;

    if (this.settings) {
      this.settings.onChange(() => this.pushUniforms());
    }
  }

  get breakDirection() {
    return this.settings ? this.settings.breakDirection : -1.0;
  }

  get heightScale() {
    return this.settings ? this.settings.getWaveHeightScale() : 1.05;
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

  /**
   * Submerged Triangular A-Frame Sandbar Depth (meters) — mirrored bit-for-bit in oceanMesh.js.
   * Shallow sandbar ridge centered at x = 0 expanding outward with z; deep sapphire water on both flanks.
   */
  sampleReefDepth(worldX, worldZ) {
    const dz = worldZ - this.reefOriginZ;
    const halfSpread = Math.max(0.0, dz / (this.reefSlope * 1.15));
    const across = (halfSpread + 6.0) - Math.abs(worldX);
    const shelfMask = smoothstep(-26.0, 14.0, across) * smoothstep(-30.0, 20.0, dz);
    return lerp(14.5, 2.1, shelfMask);
  }

  /**
   * Returns { height, foam, faceEnergy } matching evaluate_ocean_3d() in GLSL bit-for-bit.
   * A-Frame Peak: breaks at x = 0 and peels symmetrically both Left (+X) and Right (-X)!
   */
  evaluateRaw(worldX, worldZ, t = this.simTime) {
    const distX = Math.abs(worldX);
    const effHeight = this.baseWaveHeight * this.heightScale;
    const steep = this.steepness;
    const sizeStretch = clamp(effHeight / 2.60, 0.78, 2.35);

    // Living uneven 3D ocean surface: 3 non-harmonic directional cross-swells & offshore ribs
    const ph1 = worldZ * 0.092 + worldX * 0.024 - t * 0.84;
    const ph2 = worldZ * 0.168 - worldX * 0.088 - t * 1.24;
    const ph3 = worldZ * 0.285 + worldX * 0.145 + t * 1.62;
    let h =
      Math.sin(ph1) * this.swellAmp1 +
      Math.sin(ph2) * this.swellAmp2 +
      Math.sin(ph3) * this.swellAmp3;

    let foam = 0.0;
    let faceEnergy = 0.0;

    for (let i = 0; i < NUM_SET_WAVES; i++) {
      const age = posMod(t - i * this.waveSpacing, this.setPeriod);
      const zCrest = this.zSpawn + age * this.waveSpeed;

      const dz = zCrest - this.reefOriginZ;
      const halfSpread = Math.max(0.0, dz / (this.reefSlope * 1.15));

      // Classic triangular A-frame V-wedge refraction: peak leads slightly while both shoulders wrap cleanly
      const crestWobble = Math.sin(worldX * 0.055 - t * 0.42 + i * 1.7) * 0.72;
      const wrapOffset = clamp((halfSpread - distX) * 0.038, -4.5, 4.5) + crestWobble;
      const localZCrest = zCrest - wrapOffset;
      const u = worldZ - localZCrest;

      const uScale = Math.max(sizeStretch, 1.0);
      if (u < -66.0 * uScale || u > 56.0 * uScale) continue;

      const entryEnv = smoothstep(this.zSpawn + 6.0, this.zSpawn + 24.0, zCrest);
      const exitEnv = 1.0 - smoothstep(this.zFadeOut - 14.0, this.zFadeOut, zCrest);
      const lifeEnv = entryEnv * exitEnv;
      if (lifeEnv <= 0.001) continue;

      const shoal = smoothstep(-34.0, 12.0, dz);

      // p > 0 = inside breaking A-frame peak; p ~ -4.5 = pocket on EITHER shoulder; p < -6 = open wall
      const p = halfSpread - distX;
      const crestSpill = smoothstep(-2.4, 7.2, p) * shoal;
      const pocket = Math.exp(-Math.pow((p + 4.5) / (14.5 * sizeStretch), 2.0)) * shoal;
      const shoulderEnv = smoothstep(-124.0, -16.0, p);

      const sandbarReform = 0.16 * Math.exp(-Math.pow((dz - 138.0) / 38.0, 2.0));
      const sectionPulse = (1.0 + sandbarReform + 0.11 * Math.sin(worldX * 0.095 - t * 0.65 + i * 2.1)) * shoal + (1.0 - shoal);
      let lineAmp = lerp(0.54, 1.0, shoulderEnv) * sectionPulse;
      lineAmp += 0.23 * pocket;
      lineAmp = lerp(lineAmp, 0.80, crestSpill * 0.62);
      const waveAmp = effHeight * lerp(0.52, 1.0, shoal) * lineAmp * lifeEnv;

      let wFront = (lerp(9.0, 5.6, shoal) * sizeStretch) / steep;
      wFront = lerp(wFront, (4.8 * sizeStretch) / steep, pocket * 0.64);
      const wBack = 14.5 * sizeStretch;
      const width = lerp(wBack, wFront, smoothstep(-3.0, 3.0, u));

      const crestBell = Math.exp(-Math.pow(u / width, 2.0));
      const troughDepth = (0.28 + 0.10 * pocket) * clamp(steep, 1.0, 1.35);
      const trough = -troughDepth * shoal * Math.exp(-Math.pow((u - 1.36 * wFront) / (0.86 * wFront), 2.0));
      const peakLift = (0.18 * steep) * pocket * Math.exp(-Math.pow((u - 0.18 * sizeStretch) / (1.85 * sizeStretch / steep), 2.0));
      const faceRib = Math.sin(worldX * 0.24 - u * 0.36 + t * 1.4) * 0.055 * crestBell * shoal;

      h += waveAmp * (crestBell + trough + peakLift) + faceRib;

      // Crisp feathered offshore crest foam peeling symmetrically off both lips of the A-frame peak
      const foamWidth = (1.32 * sizeStretch) / Math.sqrt(steep);
      const topBand = Math.exp(-Math.pow((u - 0.32 * sizeStretch / steep) / foamWidth, 2.0));
      const spillFoam = smoothstep(-4.8, 2.0, p) * (1.0 - smoothstep(14.0, 38.0, p)) * topBand * shoal * 0.88;
      const trailLace = crestSpill * Math.exp(-Math.pow((u - 1.05 * sizeStretch / steep) / (foamWidth * 1.24), 2.0)) * 0.44;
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

    const shorePush = center.foam * 2.9 + center.faceEnergy * 2.2 + Math.max(center.height, 0.0) * 0.45;
    // A-frame outward peel flow: pushes smoothly down whichever shoulder you commit to!
    const sideDir = Math.abs(worldX) > 1.5 ? Math.sign(worldX) : -this.breakDirection;
    const lateralPeelFlow = sideDir * center.faceEnergy * 1.22;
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
      const halfSpread = Math.max(0.0, (zCrest - this.reefOriginZ) / (this.reefSlope * 1.15));
      // Emit BOTH Right-Hander (-X) and Left-Hander (+X) peel lips for dual-shoulder A-frame spray!
      const wxR = -halfSpread;
      const wyR = this.sampleHeight(wxR, zCrest, t);
      pts.push(new THREE.Vector3(wxR, wyR, zCrest));
      if (halfSpread > 1.0) {
        const wxL = halfSpread;
        const wyL = this.sampleHeight(wxL, zCrest, t);
        pts.push(new THREE.Vector3(wxL, wyL, zCrest));
      }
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
    // Line up right at the A-frame peak so you can drop Left or Right on every wave!
    const wx = -3.8 * this.breakDirection;
    const wz = this.reefOriginZ - 4.0;
    const wy = this.sampleHeight(wx, wz, this.simTime);
    return new THREE.Vector3(wx, wy, wz);
  }
}
