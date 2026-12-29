import { buildQuiverBoardMeshGroup } from './boardBuilder.js';
import * as THREE from 'three';

function clamp(v, lo, hi) {
  return Math.max(lo, Math.min(hi, v));
}

function lerp(a, b, t) {
  return a + (b - a) * t;
}

function wrapAngle(a) {
  while (a > Math.PI) a -= Math.PI * 2;
  while (a < -Math.PI) a += Math.PI * 2;
  return a;
}

/**
 * Arctic Drift — 6'4" Campbell-Inspired Bonzer 5-Fin:
 * - Sleek pulled nose, deep double-concave bottom channel feel, 4 canted low-profile side runners + swept center fin.
 * - High-speed drive and locked-in rail hold through punchy Lofoten fjord cobble wedges.
 * - Ice-slate & glacier-cream volan resin tint with dark charcoal-pine center stringer.
 */
export class SupBoard {
  constructor(waveField, coastalEnv, settings) {
    this.waveField = waveField;
    this.coastalEnv = coastalEnv;
    this.settings = settings;

    this.boardLength = 1.93; // 6'4" Bonzer 5-Fin
    this.boardWidth = 0.52;

    this.gravitySlopeGain = 28.5;
    this.planingBoostGain = 26.8;
    this.forwardDragCoeff = 0.118;
    this.finLateralGrip = 8.8; // Locked-in 5-fin Bonzer channel drive!
    this.carveTurnGain = 0.72; // Fast, crisp high-speed rail carves
    this.yawDamping = 3.5;
    this.maxSurfSpeed = 16.8;

    this.group = new THREE.Group();
    this.visualRoot = new THREE.Group();
    this.group.add(this.visualRoot);

    this.velocity = new THREE.Vector3();
    this.yaw = Math.PI - 0.24;
    this.yawRate = 0.0;
    this.visualPitch = 0.0;
    this.visualRoll = 0.0;
    this.deckHeightY = 0.0;

    this.armCarveInput = 0.0;
    this._prevCarveInput = 0.0;
    this.pumpBoost = 0.0;
    this.armSpreadFactor = 0.8;
    this.assistYawInput = 0.0;
    this.stallInput = 0.0;
    this.trimInput = 0.0;

    this.isWaitingOutBack = true;
    this.isRidingWave = false;
    this.isInBarrel = false;
    this.isWipedOut = false;
    this._wipeoutTimer = 0.0;
    this._bayIdleTimer = 0.0;
    this._curtainCooldown = 0.0;
    this._balance = 1.0;
    this._lastFramePos = new THREE.Vector3();

    this.onWaveCaught = null;
    this.onBarrelEntered = null;
    this.onBarrelExited = null;
    this.onFoamCurtainHit = null;
    this.onWipedOut = null;
    this.onReset = null;
    this.onBuoyBounce = null;
    this._buoyCooldown = 0.0;

    this._buildVisual();
    this._activeBoardId = null;
    this._isFinlessDrift = false;
    if (this.settings && this.settings.getBoardSpec) {
      this.applyBoardSpec(this.settings.getBoardSpec());
    }
    if (this.settings && this.settings.onChange) {
      this.settings.onChange(() => {
        if (this.settings.selectedBoardId && this.settings.selectedBoardId !== this._activeBoardId) {
          this.applyBoardSpec(this.settings.getBoardSpec());
        }
      });
    }
    this._buildWakeSpray();
    this.resetToLineup();

    if (this.settings) {
      this.settings.onChange(() => this.resetToLineup());
    }
  }

  setWorld(waveField, coastalEnv) {
    this.waveField = waveField;
    this.coastalEnv = coastalEnv;
    this.resetToLineup();
  }

  get position() {
    return this.group.position;
  }

  getForwardXZ() {
    return new THREE.Vector3(-Math.sin(this.yaw), 0.0, -Math.cos(this.yaw)).normalize();
  }

  getRightXZ() {
    return new THREE.Vector3(Math.cos(this.yaw), 0.0, -Math.sin(this.yaw)).normalize();
  }

  resetToLineup() {
    const bdir = this.settings ? this.settings.breakDirection : 1.0;
    if (this.waveField) {
      const spawn = this.waveField.getLineupSpawnPosition();
      this.group.position.copy(spawn);
      this.deckHeightY = spawn.y;
    } else {
      this.group.position.set(14.0 * bdir, 0.0, -18.0);
      this.deckHeightY = 0.0;
    }

    this.yaw = Math.PI - 0.24 * bdir;
    this.yawRate = 0.0;
    this.velocity.set(0, 0, 0);
    this.visualPitch = 0.0;
    this.visualRoll = 0.0;
    this.stallInput = 0.0;
    this.trimInput = 0.0;
    this.pumpBoost = 0.0;
    this._prevCarveInput = 0.0;
    this.isWaitingOutBack = true;
    this.isRidingWave = false;
    this.isWipedOut = false;
    this._wipeoutTimer = 0.0;
    this._bayIdleTimer = 0.0;
    this._curtainCooldown = 0.0;
    this._balance = 1.0;
    this._lastFramePos.copy(this.group.position);
    this._applyVisualTransform();

    if (this.settings) {
      this.settings.recordRideFinished();
      this.settings.rideState = 'OUT BACK';
      this.settings.pumpBoost = 0.0;
      this.settings.balanceStability = 1.0;
    }
    if (this.onReset) this.onReset();
  }

  triggerWipeout(reason = 'wave') {
    if (this.isWipedOut) return;
    this.isWipedOut = true;
    this._wipeoutTimer = 1.55;
    this.isRidingWave = false;
    this.isWaitingOutBack = false;
    this.pumpBoost = 0.0;
    this.velocity.multiplyScalar(reason === 'rock' ? -0.18 : 0.28);
    if (this.settings) {
      this.settings.recordRideFinished();
      this.settings.rideState = 'WIPEOUT';
      this.settings.pumpBoost = 0.0;
    }
    if (this.onWipedOut) this.onWipedOut(reason);
  }

  step(delta) {
    if (!this.waveField) return;
    const fwd = this.getForwardXZ();
    const right = this.getRightXZ();

    const pos = this.group.position;
    const halfL = this.boardLength * 0.45;
    const halfW = this.boardWidth * 0.48;

    const sCenter = this.waveField.sampleFull(pos.x, pos.z);
    const hNose = this.waveField.sampleHeight(pos.x + fwd.x * halfL, pos.z + fwd.z * halfL);
    const hTail = this.waveField.sampleHeight(pos.x - fwd.x * halfL, pos.z - fwd.z * halfL);
    const hRight = this.waveField.sampleHeight(pos.x + right.x * halfW, pos.z + right.z * halfW);
    const hLeft = this.waveField.sampleHeight(pos.x - right.x * halfW, pos.z - right.z * halfW);

    const waveH = sCenter.height;
    const waterVel = sCenter.waterVelocity;
    const foam = sCenter.foam;
    const faceEnergy = sCenter.faceEnergy;

    if (this.isWipedOut) {
      this._wipeoutTimer -= delta;
      this.velocity.lerp(waterVel.clone().multiplyScalar(0.25), clamp(delta * 4.0, 0, 1));
      this.yawRate = lerp(this.yawRate, 0.0, clamp(delta * 4.0, 0, 1));
      this._finishStep(delta, waveH, hNose, hTail, hRight, hLeft, fwd, faceEnergy);
      if (this._wipeoutTimer <= 0.0) {
        this.resetToLineup();
      }
      return;
    }

    const pitchSlope = (hTail - hNose) / (2.0 * halfL);
    const rollSlope = (hLeft - hRight) / (2.0 * halfW);

    // Early, effortless Mini Mal glide entry!
    if (this.isWaitingOutBack) {
      const lineupPos = this.waveField.getLineupSpawnPosition();
      const bdir = this.settings ? this.settings.breakDirection : 1.0;
      const targetYaw = Math.PI - 0.24 * bdir;

      if ((faceEnergy > 0.12 && pitchSlope > 0.025) || (waveH > 0.60 && pitchSlope > 0.05)) {
        this.isWaitingOutBack = false;
        this.velocity.copy(fwd.clone().multiplyScalar(7.4));
      } else {
        pos.x = lerp(pos.x, lineupPos.x, clamp(delta * 1.8, 0, 1));
        pos.z = lerp(pos.z, lineupPos.z, clamp(delta * 1.8, 0, 1));
        this.yaw = lerp(this.yaw, targetYaw, clamp(delta * 2.5, 0, 1));
        this.velocity.multiplyScalar(Math.exp(-3.0 * delta));
        this._finishStep(delta, waveH, hNose, hTail, hRight, hLeft, fwd, faceEnergy);
        return;
      }
    }

    const stall = clamp(this.stallInput, 0.0, 1.0);
    const trim = clamp(this.trimInput, 0.0, 1.0);
    const carveSens = this.settings ? this.settings.carveSensitivity : 1.05;
    const effCarve = clamp(this.armCarveInput * carveSens, -1.5, 1.5);

    // Rail-to-Rail Kinetic Exchange ("trading rail for rail")
    const carveRate = Math.abs(effCarve - this._prevCarveInput) / Math.max(delta, 0.008);
    this._prevCarveInput = effCarve;
    const onWaveSupport = faceEnergy > 0.12 || this.isRidingWave;
    if (onWaveSupport && stall < 0.25) {
      const transitionGain = clamp((carveRate - 0.32) * 0.36, 0.0, 1.2);
      const railEngageGain = Math.abs(effCarve) > 0.26 ? Math.abs(effCarve) * 0.18 : 0.0;
      this.pumpBoost = clamp(this.pumpBoost + (transitionGain + railEngageGain) * delta, 0.0, 1.0);
    }
    this.pumpBoost *= Math.exp(-(0.45 + stall * 1.6) * delta);

    const relVel = this.velocity.clone().addScaledVector(waterVel, -0.55);
    const vFwd = relVel.dot(fwd);
    const vLat = relVel.dot(right);
    const speedFwd = this.velocity.dot(fwd);

    const accel = new THREE.Vector3();
    const stallDriveScale = 1.0 - stall * 0.44;
    accel.addScaledVector(fwd, pitchSlope * this.gravitySlopeGain * stallDriveScale);
    accel.addScaledVector(right, rollSlope * this.gravitySlopeGain * 0.35);

    if (faceEnergy > 0.13 && pitchSlope > 0.02) {
      const catchBoost = faceEnergy * clamp(pitchSlope * 3.0, 0.24, 1.45) * this.planingBoostGain * stallDriveScale;
      accel.addScaledVector(fwd, catchBoost);
      accel.z += faceEnergy * 3.1 * stallDriveScale;
    }

    if (this.pumpBoost > 0.03 && onWaveSupport) {
      const waveSupport = clamp(faceEnergy * 2.2 + 0.35, 0.35, 1.0);
      accel.addScaledVector(fwd, this.pumpBoost * 4.4 * waveSupport * stallDriveScale);
    }

    if (trim > 0.02 && onWaveSupport) {
      const waveSupport = clamp(faceEnergy * 2.2 + 0.35, 0.35, 1.0);
      accel.addScaledVector(fwd, trim * 5.0 * waveSupport);
    }

    if (foam > 0.55) {
      accel.z += foam * 2.2;
    }

    const effForwardDrag = this.forwardDragCoeff * (1.0 - trim * 0.26 - this.pumpBoost * 0.20) + stall * 1.48;
    const effQuadDrag = 0.013 * (1.0 - trim * 0.22 - this.pumpBoost * 0.18) + stall * 0.072;
    const effFinGrip = this.finLateralGrip * (1.0 + stall * 0.35);
    accel.addScaledVector(fwd, -(vFwd * effForwardDrag + vFwd * Math.abs(vFwd) * effQuadDrag));
    accel.addScaledVector(right, -(vLat * effFinGrip));

    const speedForCarve = clamp(Math.abs(speedFwd), 0.0, 14.0);
    const carveYawAccel = -effCarve * (0.86 + speedForCarve * this.carveTurnGain);
    const assistYawAccel = -this.assistYawInput * 1.50;

    this.yawRate += (carveYawAccel + assistYawAccel) * delta;
    this.yawRate *= Math.exp(-this.yawDamping * delta);
    this.yawRate = clamp(this.yawRate, -2.9, 2.9);
    this.yaw = wrapAngle(this.yaw + this.yawRate * delta);

    this.velocity.addScaledVector(accel, delta);
    this.velocity.y = 0.0;
    const horizSpeed = this.velocity.length();
    const effMaxSpeed = this.maxSurfSpeed + trim * 1.6 + this.pumpBoost * 2.5;
    if (horizSpeed > effMaxSpeed) {
      this.velocity.multiplyScalar(effMaxSpeed / horizSpeed);
    }

    this._buoyCooldown = Math.max(0.0, this._buoyCooldown - delta);
    if (this.coastalEnv && this.coastalEnv.lineupBuoy) {
      const buoyPos = this.coastalEnv.lineupBuoy.position;
      const dx = pos.x - buoyPos.x;
      const dz = pos.z - buoyPos.z;
      const hullR = this.coastalEnv.lineupBuoyRadius || 1.18;
      const buoyRad = hullR + Math.max(this.boardWidth * 0.95, 0.55);
      const dist = Math.hypot(dx, dz);
      if (dist < buoyRad) {
        const nx = dist > 0.001 ? dx / dist : 0.0;
        const nz = dist > 0.001 ? dz / dist : -1.0;
        pos.x = buoyPos.x + nx * (buoyRad + 0.06);
        pos.z = buoyPos.z + nz * (buoyRad + 0.06);
        const vn = this.velocity.x * nx + this.velocity.z * nz;
        const impactSpeed = Math.max(Math.abs(vn), this.velocity.length() * 0.5, 2.2);
        if (vn < 0.0) {
          const bounceImpulse = -1.65 * vn;
          this.velocity.x += nx * bounceImpulse;
          this.velocity.z += nz * bounceImpulse;
        }
        const newVn = this.velocity.x * nx + this.velocity.z * nz;
        if (newVn < 3.4) {
          this.velocity.x += nx * (3.4 - newVn);
          this.velocity.z += nz * (3.4 - newVn);
        }
        const crossSpin = fwd.x * nz - fwd.z * nx;
        this.yawRate = clamp(this.yawRate + Math.sign(crossSpin || 1) * 1.15, -3.2, 3.2);
        this.visualRoll = clamp(this.visualRoll + Math.sign(crossSpin || 1) * 0.22, -0.7, 0.7);
        if (this._buoyCooldown <= 0.0) {
          this._buoyCooldown = 0.45;
          if (this.coastalEnv.triggerBuoyBump) {
            this.coastalEnv.triggerBuoyBump(nx, nz, clamp(impactSpeed / 5.5, 0.5, 1.35));
          }
          if (this.onBuoyBounce) {
            this.onBuoyBounce(impactSpeed);
          }
        }
      }
    }

    if (this.coastalEnv && this.coastalEnv.rockColliders) {
      for (const rock of this.coastalEnv.rockColliders) {
        const dx = pos.x - rock.x;
        const dz = pos.z - rock.z;
        const rad = rock.r + 1.50;
        const dist = Math.hypot(dx, dz);
        if (dist < rad) {
          const nx = dist > 0.001 ? dx / dist : 0.0;
          const nz = dist > 0.001 ? dz / dist : -1.0;
          pos.x = rock.x + nx * rad;
          pos.z = rock.z + nz * rad;
          this.triggerWipeout('rock');
          break;
        }
      }
    }

    let drain = 0.0;
    const spreadBonus = 1.0 - clamp(this.armSpreadFactor, 0.0, 1.0) * 0.45;
    if (foam > 0.82 && Math.abs(effCarve) > 0.90) {
      drain += 0.62 * spreadBonus;
    }
    if (foam > 0.92 && speedFwd < 2.2) {
      drain += 0.50;
    }

    if (drain > 0.0) this._balance = Math.max(0.0, this._balance - drain * delta);
    else this._balance = Math.min(1.0, this._balance + 0.50 * delta);

    if (this._balance <= 0.02) {
      this.triggerWipeout();
    }

    const ridingNow =
      (faceEnergy > 0.18 && speedFwd > 3.6) ||
      (this.isRidingWave && speedFwd > 2.6 && (faceEnergy > 0.09 || foam > 0.25));
    if (ridingNow && !this.isRidingWave) {
      this.isRidingWave = true;
      if (this.settings) this.settings.wavesCaught += 1;
      if (this.onWaveCaught) this.onWaveCaught();
    } else if (!ridingNow && this.isRidingWave) {
      this.isRidingWave = false;
      this.isInBarrel = false;
      if (this.settings) this.settings.recordRideFinished();
    }

    const isEndless = Boolean(this.waveField && this.waveField.endless);
    const zFadeOut = (this.waveField && this.waveField.zFadeOut) ? this.waveField.zFadeOut : 240.0;
    const pastWaveEnd = !isEndless && pos.z > zFadeOut - 10.0;
    if (!this.isRidingWave && !this.isWaitingOutBack && (pastWaveEnd || speedFwd < 1.5)) {
      this._bayIdleTimer += delta;
      const idleResetDelay = pastWaveEnd ? 1.8 : 2.8;
      if (this._bayIdleTimer > idleResetDelay) {
        this.resetToLineup();
        return;
      }
    } else {
      this._bayIdleTimer = 0.0;
    }

    this._finishStep(delta, waveH, hNose, hTail, hRight, hLeft, fwd, faceEnergy);
  }

  _finishStep(delta, waveH, hNose, hTail, hRight, hLeft, fwd, faceEnergy) {
    const pos = this.group.position;
    if (this.waveField && this.waveField.endless) {
      pos.x += this.velocity.x * delta;
      pos.z += this.velocity.z * delta;
    } else {
      const zFadeOut = (this.waveField && this.waveField.zFadeOut) ? this.waveField.zFadeOut : 240.0;
      const maxX = Math.max(520.0, zFadeOut * 1.8);
      const maxZ = zFadeOut + 36.0;
      pos.x = clamp(pos.x + this.velocity.x * delta, -maxX, maxX);
      pos.z = clamp(pos.z + this.velocity.z * delta, -90.0, maxZ);
    }
    this.deckHeightY = lerp(this.deckHeightY, waveH + 0.046, clamp(delta * 14.5, 0, 1));
    pos.y = this.deckHeightY;

    const halfL = this.boardLength * 0.45;
    const halfW = this.boardWidth * 0.48;
    const speedFactor = clamp(this.velocity.length() / 7.5, 0.15, 1.0);
    const weightShiftPitch = (this.stallInput * 0.17 - this.trimInput * 0.08) * speedFactor;
    const targetPitch = clamp(Math.atan2(hNose - hTail, 2.0 * halfL) + weightShiftPitch, -0.78, 0.72);
    const targetRollWave = Math.atan2(hLeft - hRight, 2.0 * halfW);
    const carveBank = -this.armCarveInput * speedFactor * 0.42;
    const targetRoll = clamp(targetRollWave + carveBank, -0.68, 0.68);

    this.visualPitch = lerp(this.visualPitch, targetPitch, clamp(delta * 11.0, 0, 1));
    this.visualRoll = lerp(this.visualRoll, targetRoll, clamp(delta * 11.0, 0, 1));
    this._applyVisualTransform();
    this._updateWakeSpray(delta);

    const speed = this.velocity.length();
    if (this.settings) {
      this.settings.boardSpeedMps = speed;
      this.settings.pumpBoost = this.pumpBoost;
      this.settings.balanceStability = this._balance;
      if (speed > this.settings.topSpeedMps) this.settings.topSpeedMps = speed;
      if (this.isWipedOut) {
        this.settings.rideState = 'WIPEOUT';
      } else if (this.isRidingWave && this.pumpBoost > 0.42) {
        this.settings.rideState = 'CHARGING!';
        this.settings.currentRideTime += delta;
        this.settings.currentRideDistance += pos.distanceTo(this._lastFramePos);
      } else if (this.isRidingWave) {
        this.settings.rideState = 'CARVING';
        this.settings.currentRideTime += delta;
        this.settings.currentRideDistance += pos.distanceTo(this._lastFramePos);
      } else if (this.isWaitingOutBack) {
        this.settings.rideState = 'OUT BACK';
      } else if (faceEnergy > 0.14 && this.velocity.dot(fwd) > 2.0) {
        this.settings.rideState = 'DROP-IN';
      } else {
        this.settings.rideState = 'CRUISING';
      }
    }
    this._lastFramePos.copy(pos);
  }

  _applyVisualTransform() {
    this.group.rotation.set(0, this.yaw, 0);
    this.visualRoot.rotation.set(this.visualPitch, 0, this.visualRoll);
  }

  applyBoardSpec(spec) {
    if (!spec) return;
    this._activeBoardId = spec.id;
    this.boardLength = spec.length;
    this.boardWidth = spec.width;
    if (spec.physics) {
      this.gravitySlopeGain = spec.physics.gravitySlopeGain;
      this.planingBoostGain = spec.physics.planingBoostGain;
      this.forwardDragCoeff = spec.physics.forwardDragCoeff;
      this.finLateralGrip = spec.physics.finLateralGrip;
      this.carveTurnGain = spec.physics.carveTurnGain;
      this.yawDamping = spec.physics.yawDamping;
      this.maxSurfSpeed = spec.physics.maxSurfSpeed;
      this._isFinlessDrift = Boolean(spec.physics.finlessDrift);
    }
    for (let i = this.visualRoot.children.length - 1; i >= 0; i--) {
      const child = this.visualRoot.children[i];
      if (child !== this._wakeMesh && child !== this._biolumLight) {
        this.visualRoot.remove(child);
      }
    }
    this.visualRoot.add(buildQuiverBoardMeshGroup(spec));
  }

  _buildVisual() {
    // 6'4" Campbell-inspired Bonzer 5-Fin — ice-slate & glacier-cream volan resin tint + charcoal-pine stringer
    const hullGeo = this._createSurfboardGeometry();
    const { albedoTex, roughTex } = this._createBoardTextures();

    const hullMat = new THREE.MeshPhysicalMaterial({
      color: albedoTex ? 0xffffff : 0xe4edf2,
      map: albedoTex || null,
      roughnessMap: roughTex || null,
      roughness: roughTex ? 1.0 : 0.15,
      metalness: 0.05,
      clearcoat: 0.90,
      clearcoatRoughness: 0.10,
    });
    const hullMesh = new THREE.Mesh(hullGeo, hullMat);
    this.visualRoot.add(hullMesh);

    const plugMat = new THREE.MeshStandardMaterial({ color: 0x10222e, roughness: 0.48 });
    const leashPlug = new THREE.Mesh(new THREE.CylinderGeometry(0.014, 0.014, 0.010, 12), plugMat);
    leashPlug.position.set(0, 0.044, 0.85);
    this.visualRoot.add(leashPlug);

    // Translucent sea-glass emerald Bonzer 5-fin cluster (1 swept center fin + 4 low canted Bonzer side runners)
    const finMat = new THREE.MeshPhysicalMaterial({
      color: 0x2c7a6b,
      roughness: 0.12,
      metalness: 0.05,
      transparent: true,
      opacity: 0.86,
      clearcoat: 0.92,
    });

    const centerFin = new THREE.Mesh(this._createSingleFinGeometry(0.165, 0.178, 0.011), finMat);
    centerFin.position.set(0, 0.002, 0.76);
    this.visualRoot.add(centerFin);

    // 4 low-profile canted Bonzer side-runner fins (front pair + rear pair)
    const runnerGeo = this._createSingleFinGeometry(0.11, 0.062, 0.008);
    const runnerConfigs = [
      { x: -0.155, z: 0.56, cant: 0.34, toe: -0.07 },
      { x:  0.155, z: 0.56, cant: -0.34, toe:  0.07 },
      { x: -0.132, z: 0.72, cant: 0.34, toe: -0.06 },
      { x:  0.132, z: 0.72, cant: -0.34, toe:  0.06 },
    ];
    for (const rc of runnerConfigs) {
      const runner = new THREE.Mesh(runnerGeo, finMat);
      runner.position.set(rc.x, 0.006, rc.z);
      runner.rotation.set(0, rc.toe, rc.cant);
      this.visualRoot.add(runner);
    }
  }

  _createBoardTextures() {
    if (typeof document === 'undefined') return { albedoTex: null, roughTex: null };

    const W = 1024;
    const H = 512;

    // --- 1. Albedo Canvas: Arctic Ice-Slate & Glacier-Cream Volan Resin Tint ---
    const c = document.createElement('canvas');
    c.width = W;
    c.height = H;
    const ctx = c.getContext('2d');

    const baseGrad = ctx.createLinearGradient(0, 0, 0, H);
    baseGrad.addColorStop(0.0, '#163f4f');
    baseGrad.addColorStop(0.14, '#2a6475');
    baseGrad.addColorStop(0.24, '#e6eef0');
    baseGrad.addColorStop(0.50, '#f4f6f4');
    baseGrad.addColorStop(0.76, '#e6eef0');
    baseGrad.addColorStop(0.86, '#2a6475');
    baseGrad.addColorStop(1.0, '#163f4f');
    ctx.fillStyle = baseGrad;
    ctx.fillRect(0, 0, W, H);

    // Subtle volan fiberglass cloth weave
    ctx.fillStyle = 'rgba(26, 62, 74, 0.032)';
    for (let x = 0; x < W; x += 6) ctx.fillRect(x, 0, 1, H);
    for (let y = 0; y < H; y += 6) ctx.fillRect(0, y, W, 1);

    // Nordic fjord resin-panel bands (Deep Fjord Teal · Aurora Mint Pin · Glacier Slate)
    ctx.save();
    ctx.fillStyle = '#184454';
    ctx.fillRect(0, 0, W * 0.13, H);
    ctx.fillStyle = '#6ec4a8';
    ctx.fillRect(W * 0.13, 0, W * 0.018, H);
    ctx.fillStyle = '#0f2b38';
    ctx.fillRect(W * 0.148, 0, W * 0.010, H);

    ctx.fillStyle = '#184454';
    ctx.fillRect(W * 0.87, 0, W * 0.13, H);
    ctx.fillStyle = '#6ec4a8';
    ctx.fillRect(W * 0.852, 0, W * 0.018, H);
    ctx.fillStyle = '#0f2b38';
    ctx.fillRect(W * 0.842, 0, W * 0.010, H);
    ctx.restore();

    // Dark charcoal-pine center stringer + subtle frost-teal pinstripes
    const cy = H * 0.5;
    ctx.fillStyle = '#26343c';
    ctx.fillRect(0, cy - 6, W, 12);
    ctx.fillStyle = '#10181d';
    ctx.fillRect(0, cy - 8, W, 2);
    ctx.fillRect(0, cy + 6, W, 2);
    ctx.fillStyle = 'rgba(44, 122, 107, 0.48)';
    ctx.fillRect(0, cy - 54, W, 2.5);
    ctx.fillRect(0, cy + 51.5, W, 2.5);

    // Lofoten shaper laminate medallion facing the surfer
    ctx.save();
    ctx.translate(W * 0.31, cy);
    ctx.rotate(Math.PI * 0.5);
    ctx.fillStyle = '#0f2b38';
    ctx.beginPath();
    ctx.ellipse(0, 0, 68, 34, 0, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = '#8ad6b4';
    ctx.lineWidth = 3.5;
    ctx.stroke();
    ctx.fillStyle = '#f2f7f8';
    ctx.font = 'bold 16px Georgia, serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('ARCTIC DRIFT', 0, -7);
    ctx.fillStyle = '#8ad6b4';
    ctx.font = 'bold 10px monospace';
    ctx.fillText("6'4\" BONZER 5", 0, 11);
    ctx.restore();

    // Cold-water surf wax bumps over stance zone
    for (let i = 0; i < 640; i++) {
      const wx = W * (0.29 + ((i * 73) % 480) / 1000.0);
      const wy = H * (0.14 + ((i * 197) % 720) / 1000.0);
      const r = 1.5 + (i % 4) * 1.4;
      ctx.fillStyle = `rgba(248, 252, 255, ${(0.12 + (i % 5) * 0.03).toFixed(2)})`;
      ctx.beginPath();
      ctx.arc(wx, wy, r, 0, Math.PI * 2);
      ctx.fill();
    }

    const rc = document.createElement('canvas');
    rc.width = 512;
    rc.height = 256;
    const rctx = rc.getContext('2d');
    rctx.fillStyle = '#202020';
    rctx.fillRect(0, 0, 512, 256);

    for (let i = 0; i < 1200; i++) {
      const wx = 512 * (0.29 + ((i * 79) % 480) / 1000.0);
      const wy = 256 * (0.14 + ((i * 193) % 720) / 1000.0);
      const r = 2.0 + (i % 5) * 1.7;
      rctx.fillStyle = `rgba(214, 214, 214, ${(0.34 + (i % 4) * 0.12).toFixed(2)})`;
      rctx.beginPath();
      rctx.arc(wx, wy, r, 0, Math.PI * 2);
      rctx.fill();
    }

    const albedoTex = new THREE.CanvasTexture(c);
    albedoTex.colorSpace = THREE.SRGBColorSpace;
    albedoTex.anisotropy = 4;

    const roughTex = new THREE.CanvasTexture(rc);
    roughTex.anisotropy = 4;

    return { albedoTex, roughTex };
  }

  _createSingleFinGeometry(baseLen, depth, thick) {
    // Swept Campbell-inspired Bonzer fin template
    const shape = new THREE.Shape();
    shape.moveTo(0, 0);
    shape.bezierCurveTo(baseLen * 0.34, -depth * 0.44, baseLen * 0.80, -depth * 0.94, baseLen * 1.18, -depth);
    shape.bezierCurveTo(baseLen * 1.00, -depth * 0.56, baseLen * 0.84, -depth * 0.22, baseLen * 0.74, 0);
    shape.closePath();

    const geo = new THREE.ExtrudeGeometry(shape, {
      depth: thick,
      bevelEnabled: true,
      bevelThickness: thick * 0.28,
      bevelSize: thick * 0.22,
      bevelSegments: 2,
    });
    geo.translate(-baseLen * 0.38, 0, -thick * 0.5);
    geo.rotateY(-Math.PI * 0.5);
    geo.computeVertexNormals();
    return geo;
  }

  _createSurfboardGeometry() {
    // 13-station x 24-ring lofted 6'4" Bonzer 5-Fin (1.93m x 0.52m: pulled nose, wide forward chest, diamond-pin tail)
    const stations = [
      { z: -0.96, hw: 0.042, rk: 0.118, th: 0.022 }, // Sleek pulled Bonzer nose
      { z: -0.86, hw: 0.132, rk: 0.072, th: 0.042 },
      { z: -0.72, hw: 0.198, rk: 0.040, th: 0.056 },
      { z: -0.54, hw: 0.238, rk: 0.018, th: 0.066 },
      { z: -0.34, hw: 0.258, rk: 0.007, th: 0.072 },
      { z: -0.12, hw: 0.262, rk: 0.002, th: 0.074 }, // Wide point forward for fast fjord-wedge paddle & drive
      { z:  0.10, hw: 0.254, rk: 0.000, th: 0.072 },
      { z:  0.32, hw: 0.238, rk: 0.004, th: 0.066 },
      { z:  0.52, hw: 0.212, rk: 0.010, th: 0.058 },
      { z:  0.70, hw: 0.176, rk: 0.018, th: 0.048 },
      { z:  0.82, hw: 0.136, rk: 0.026, th: 0.038 },
      { z:  0.90, hw: 0.092, rk: 0.034, th: 0.028 },
      { z:  0.96, hw: 0.044, rk: 0.040, th: 0.018 }, // Pulled rounded-pin Bonzer tail for hold in steep wedges
    ];
    const ringPts = 24;
    const zMin = stations[0].z;
    const zMax = stations[stations.length - 1].z;

    const verts = [];
    const uvs = [];
    const indices = [];

    for (let i = 0; i < stations.length; i++) {
      const st = stations[i];
      const u = (st.z - zMin) / (zMax - zMin);
      const ht = st.th * 0.5;
      for (let j = 0; j < ringPts; j++) {
        const ang = (j / ringPts) * Math.PI * 2;
        const ca = Math.cos(ang);
        const sa = Math.sin(ang);
        const x = ca * st.hw;
        let y = sa * ht + st.rk;
        if (sa > 0) y = lerp(y, st.rk + ht * 0.88, 0.40);
        else y = lerp(y, st.rk - ht * 0.84, 0.22);

        verts.push(x, y, st.z);
        const v = (x / Math.max(st.hw, 0.04)) * 0.46 + 0.5;
        uvs.push(clamp(u, 0, 1), clamp(v, 0, 1));
      }
    }

    for (let i = 0; i < stations.length - 1; i++) {
      for (let j = 0; j < ringPts; j++) {
        const jn = (j + 1) % ringPts;
        const a = i * ringPts + j;
        const b = (i + 1) * ringPts + j;
        const c = (i + 1) * ringPts + jn;
        const d = i * ringPts + jn;
        indices.push(a, c, b);
        indices.push(a, d, c);
      }
    }

    const noseIdx = verts.length / 3;
    verts.push(0, stations[0].rk + 0.008, zMin - 0.024);
    uvs.push(0.0, 0.5);
    for (let j = 0; j < ringPts; j++) {
      const jn = (j + 1) % ringPts;
      indices.push(noseIdx, j, jn);
    }

    const tailIdx = verts.length / 3;
    const last = stations.length - 1;
    verts.push(0, stations[last].rk + 0.004, zMax + 0.014);
    uvs.push(1.0, 0.5);
    for (let j = 0; j < ringPts; j++) {
      const jn = (j + 1) % ringPts;
      indices.push(tailIdx, last * ringPts + jn, last * ringPts + j);
    }

    const geom = new THREE.BufferGeometry();
    geom.setAttribute('position', new THREE.Float32BufferAttribute(verts, 3));
    geom.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
    geom.setIndex(indices);
    geom.computeVertexNormals();
    return geom;
  }

  _buildWakeSpray() {
    this._wakeCount = 60;
    const geo = new THREE.IcosahedronGeometry(0.082, 0);
    this._wakeMat = new THREE.MeshBasicMaterial({
      color: 0xfffaf0,
      transparent: true,
      opacity: 0.62,
      depthWrite: false,
    });
    this._wakeMesh = new THREE.InstancedMesh(geo, this._wakeMat, this._wakeCount);
    this._wakeMesh.frustumCulled = false;
    this._wakeData = [];
    for (let i = 0; i < this._wakeCount; i++) {
      this._wakeData.push({ pos: new THREE.Vector3(), vel: new THREE.Vector3(), life: Math.random() });
    }
    this._dummy = new THREE.Object3D();
    this._biolumActive = false;
    this._biolumLight = new THREE.PointLight(0x18f0ff, 0.0, 5.5, 1.6);
    this._biolumLight.position.set(0.0, 0.16, 0.72);
    this.visualRoot.add(this._biolumLight);
    this.visualRoot.add(this._wakeMesh);
  }

  _updateWakeSpray(delta) {
    const speed = this.velocity.length();
    const stall = clamp(this.stallInput, 0.0, 1.0);
    const carveMag = Math.abs(this.armCarveInput);
    const carveDir = Math.sign(this.armCarveInput || 0);
    const active = speed > 2.2 && !this.isWipedOut;

    // Electric cyan-blue bioluminescent plankton wake & rail underglow on Night Glass!
    const isNightGlass = Boolean(this.settings && this.settings.selectedBreakId === 'night-glass');
    if (isNightGlass !== this._biolumActive && this._wakeMat) {
      this._biolumActive = isNightGlass;
      if (isNightGlass) {
        this._wakeMat.color.setHex(0x28f4ff);
        this._wakeMat.opacity = 0.90;
        this._wakeMat.blending = THREE.AdditiveBlending;
      } else {
        this._wakeMat.color.setHex(0xfffaf0);
        this._wakeMat.opacity = 0.62;
        this._wakeMat.blending = THREE.NormalBlending;
      }
      this._wakeMat.needsUpdate = true;
    }

    if (this._biolumLight) {
      if (isNightGlass && active) {
        const energy = clamp((speed - 2.0) / 8.0, 0.0, 1.0) * (0.65 + carveMag * 0.95 + stall * 0.85 + this.pumpBoost * 0.75);
        this._biolumLight.intensity = 1.15 + energy * 2.6;
        this._biolumLight.position.x = -carveDir * carveMag * 0.35;
      } else {
        this._biolumLight.intensity = 0.0;
      }
    }

    const biolumBoost = isNightGlass ? 1.24 : 1.0;

    for (let i = 0; i < this._wakeCount; i++) {
      const w = this._wakeData[i];
      w.life += delta * (2.0 + stall * 0.8 + carveMag * 0.65);
      if (w.life >= 1.0 && active) {
        const fanBias = carveMag > 0.24 ? -carveDir * (0.20 + carveMag * 0.28) : 0.0;
        w.pos.set(
          fanBias + (Math.random() - 0.5) * (0.38 + stall * 0.26),
          0.02,
          0.88 + Math.random() * 0.24
        );
        w.vel.set(
          fanBias * (2.4 + speed * 0.22) + (Math.random() - 0.5) * (1.4 + stall * 1.2),
          0.80 + Math.random() * 1.35 + carveMag * 1.20 + stall * 1.15,
          1.2 + speed * 0.30 + stall * 0.85
        );
        w.life = 0.0;
      } else {
        w.vel.y -= 6.2 * delta;
        w.pos.addScaledVector(w.vel, delta);
      }
      const sc = active
        ? Math.sin(Math.min(w.life, 1.0) * Math.PI) * (1.16 + carveMag * 0.80 + stall * 0.75) * biolumBoost
        : 0.001;
      this._dummy.position.copy(w.pos);
      this._dummy.scale.setScalar(Math.max(sc, 0.001));
      this._dummy.updateMatrix();
      this._wakeMesh.setMatrixAt(i, this._dummy.matrix);
    }
    this._wakeMesh.instanceMatrix.needsUpdate = true;
  }
}
