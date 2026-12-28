import * as THREE from 'three';

function clamp(v, lo, hi) {
  return Math.max(lo, Math.min(hi, v));
}

/**
 * Realistic Coastal Leaping Fish + White Bubble Splash (SURF VR Anthology):
 * - Custom lofted fusiform fish body (~0.68m kahawai / mullet silhouette) with
 *   countershaded blue-silver back -> pearlescent silver belly, wet specular sheen,
 *   forked crescent tail (animated mid-air swish), swept dorsal fin, pectorals & eyes.
 * - Spawns ONLY while waiting out back in the lineup, 12–22m in the rider's forward
 *   sightline, strictly rate-limited to no more than once per minute (62–96s cooldown).
 * - Triggers a crisp burst of white splash bubbles + expanding surface foam ring on
 *   both water exit and nose-first re-entry (bioluminescent cyan on Night Glass!).
 */
export class FishJumper {
  constructor(settings) {
    this.settings = settings;
    this.group = new THREE.Group();

    this._active = false;
    this._t = 0.0;
    this._duration = 1.15;
    // Quick first-sighting window (10–18s out back), then strictly >= 62s (<= 1/min)
    this._cooldown = 10.0 + Math.random() * 8.0;

    this._startX = 0;
    this._startZ = 0;
    this._endX = 0;
    this._endZ = 0;
    this._peakH = 1.7;
    this._entrySplashFired = false;

    this._buildFishMesh();
    this._buildBubbleSplash();
    this._fishRoot.visible = false;
  }

  _buildFishMesh() {
    this._fishRoot = new THREE.Group();

    // Lofted realistic fusiform fish body along local +Z (nose at +0.34, tail base at -0.34)
    const length = 0.68;
    const stations = 14;
    const radSegs = 12;
    const positions = [];
    const colors = [];
    const indices = [];

    const colBack = new THREE.Color(0x234f68);   // Deep coastal oceanic blue-green back
    const colFlank = new THREE.Color(0x9fb8c7);  // Metallic silver flank
    const colBelly = new THREE.Color(0xf0f6fa);  // Bright pearlescent silver belly
    const tmpCol = new THREE.Color();

    for (let i = 0; i <= stations; i++) {
      const s = i / stations; // 0 = nose, 1 = tail peduncle
      const z = (0.5 - s) * length;

      // Realistic kahawai/mullet profile: fuller near 32% from nose, slender tail peduncle
      let profile;
      if (s < 0.32) {
        profile = Math.pow(Math.sin((s / 0.32) * Math.PI * 0.5), 0.72);
      } else {
        const u = (s - 0.32) / 0.68;
        profile = Math.pow(Math.cos(u * Math.PI * 0.46), 1.35);
      }
      const rx = Math.max(0.005, 0.052 * profile); // Lateral width (sleek & compressed)
      const ry = Math.max(0.006, 0.095 * profile); // Vertical depth
      const yCenter = Math.sin(s * Math.PI) * 0.014; // Subtle natural dorsal arch

      for (let j = 0; j <= radSegs; j++) {
        const theta = (j / radSegs) * Math.PI * 2;
        const x = Math.cos(theta) * rx;
        const y = Math.sin(theta) * ry + yCenter;
        positions.push(x, y, z);

        // Countershading: dark blue-green dorsal -> bright silver flank -> pearlescent white belly
        const sinT = Math.sin(theta);
        if (sinT > 0.0) {
          tmpCol.copy(colFlank).lerp(colBack, Math.pow(sinT, 0.85));
        } else {
          tmpCol.copy(colFlank).lerp(colBelly, Math.pow(-sinT, 0.75));
        }
        colors.push(tmpCol.r, tmpCol.g, tmpCol.b);
      }
    }

    const ring = radSegs + 1;
    for (let i = 0; i < stations; i++) {
      for (let j = 0; j < radSegs; j++) {
        const a = i * ring + j;
        const b = a + 1;
        const c = a + ring;
        const d = c + 1;
        indices.push(a, c, b, b, c, d);
      }
    }

    const bodyGeo = new THREE.BufferGeometry();
    bodyGeo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    bodyGeo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
    bodyGeo.setIndex(indices);
    bodyGeo.computeVertexNormals();

    const bodyMat = new THREE.MeshStandardMaterial({
      vertexColors: true,
      roughness: 0.14,
      metalness: 0.58,
    });
    this._fishRoot.add(new THREE.Mesh(bodyGeo, bodyMat));

    const finMat = new THREE.MeshStandardMaterial({
      color: 0x6f8ea0,
      roughness: 0.25,
      metalness: 0.35,
      side: THREE.DoubleSide,
      transparent: true,
      opacity: 0.88,
    });

    // Forked crescent caudal tail fin (animated in mid-air)
    const tailShape = new THREE.Shape();
    tailShape.moveTo(0, 0.015);
    tailShape.quadraticCurveTo(-0.08, 0.10, -0.15, 0.14);
    tailShape.quadraticCurveTo(-0.08, 0.04, -0.055, 0.0);
    tailShape.quadraticCurveTo(-0.08, -0.04, -0.15, -0.14);
    tailShape.quadraticCurveTo(-0.08, -0.10, 0, -0.015);
    tailShape.closePath();
    const tailGeo = new THREE.ShapeGeometry(tailShape);
    tailGeo.rotateY(Math.PI * 0.5); // Align into YZ plane
    this._tailFin = new THREE.Mesh(tailGeo, finMat);
    this._tailFin.position.set(0, 0.0, -length * 0.48);
    this._fishRoot.add(this._tailFin);

    // Swept dorsal fin
    const dorsalShape = new THREE.Shape();
    dorsalShape.moveTo(0.08, 0.0);
    dorsalShape.quadraticCurveTo(0.01, 0.085, -0.09, 0.075);
    dorsalShape.lineTo(-0.11, 0.0);
    dorsalShape.closePath();
    const dorsalGeo = new THREE.ShapeGeometry(dorsalShape);
    dorsalGeo.rotateY(Math.PI * 0.5);
    const dorsalMesh = new THREE.Mesh(dorsalGeo, finMat);
    dorsalMesh.position.set(0, 0.088, 0.02);
    this._fishRoot.add(dorsalMesh);

    // Paired swept pectoral fins
    const pecShape = new THREE.Shape();
    pecShape.moveTo(0, 0);
    pecShape.quadraticCurveTo(0.02, -0.07, -0.09, -0.095);
    pecShape.lineTo(-0.06, -0.01);
    pecShape.closePath();
    const pecGeo = new THREE.ShapeGeometry(pecShape);
    pecGeo.rotateY(Math.PI * 0.5);
    const leftPec = new THREE.Mesh(pecGeo, finMat);
    leftPec.position.set(0.042, -0.02, 0.11);
    leftPec.rotation.z = 0.55;
    const rightPec = new THREE.Mesh(pecGeo, finMat);
    rightPec.position.set(-0.042, -0.02, 0.11);
    rightPec.rotation.z = -0.55;
    this._fishRoot.add(leftPec, rightPec);

    // Glossy dark eyes
    const eyeGeo = new THREE.SphereGeometry(0.011, 8, 6);
    const eyeMat = new THREE.MeshBasicMaterial({ color: 0x0b1218 });
    const eyeL = new THREE.Mesh(eyeGeo, eyeMat);
    eyeL.position.set(0.032, 0.022, 0.235);
    const eyeR = new THREE.Mesh(eyeGeo, eyeMat);
    eyeR.position.set(-0.032, 0.022, 0.235);
    this._fishRoot.add(eyeL, eyeR);

    this.group.add(this._fishRoot);
  }

  _buildBubbleSplash() {
    this._bubbleCount = 32;
    const geo = new THREE.IcosahedronGeometry(0.062, 1);
    this._bubbleMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.86,
      depthWrite: false,
    });
    this._bubbleMesh = new THREE.InstancedMesh(geo, this._bubbleMat, this._bubbleCount);
    this._bubbleMesh.frustumCulled = false;
    this._bubbles = [];
    for (let i = 0; i < this._bubbleCount; i++) {
      this._bubbles.push({
        pos: new THREE.Vector3(),
        vel: new THREE.Vector3(),
        life: 1.0,
        maxLife: 0.85,
        size: 1.0,
      });
    }
    this._dummy = new THREE.Object3D();
    this._biolumBubbles = false;
    this.group.add(this._bubbleMesh);

    // Expanding surface white bubble ring on exit / re-entry
    const ringGeo = new THREE.RingGeometry(0.18, 0.36, 24);
    ringGeo.rotateX(-Math.PI * 0.5);
    this._ringMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.0,
      side: THREE.DoubleSide,
      depthWrite: false,
    });
    this._ringMesh = new THREE.Mesh(ringGeo, this._ringMat);
    this._ringMesh.visible = false;
    this._ringLife = 1.0;
    this._ringPos = new THREE.Vector3();
    this.group.add(this._ringMesh);
  }

  _spawnSplash(x, y, z, count = 16, upwardBoost = 1.0) {
    let spawned = 0;
    for (let i = 0; i < this._bubbleCount && spawned < count; i++) {
      const b = this._bubbles[i];
      if (b.life >= 0.95) {
        const ang = Math.random() * Math.PI * 2;
        const spd = 0.55 + Math.random() * 1.45;
        b.pos.set(x + Math.cos(ang) * 0.14, y + 0.04, z + Math.sin(ang) * 0.14);
        b.vel.set(
          Math.cos(ang) * spd,
          (1.6 + Math.random() * 2.4) * upwardBoost,
          Math.sin(ang) * spd
        );
        b.life = 0.0;
        b.maxLife = 0.65 + Math.random() * 0.42;
        b.size = 0.55 + Math.random() * 0.95;
        spawned++;
      }
    }
    this._ringPos.set(x, y + 0.05, z);
    this._ringLife = 0.0;
    this._ringMesh.visible = true;
  }

  _startJump(waveField, supBoard, coastalAudio) {
    const fwd = supBoard.getForwardXZ();
    const right = supBoard.getRightXZ();
    const distAhead = 12.0 + Math.random() * 10.0;
    const latOffset = (Math.random() - 0.5) * 14.0;

    this._startX = supBoard.position.x + fwd.x * distAhead + right.x * latOffset;
    this._startZ = supBoard.position.z + fwd.z * distAhead + right.z * latOffset;

    // Arc gracefully mostly across the rider's view so the full silver silhouette reads clearly
    const jumpAngle = Math.atan2(right.z, right.x) + (Math.random() < 0.5 ? 0 : Math.PI) + (Math.random() - 0.5) * 0.8;
    const span = 3.2 + Math.random() * 1.5;
    this._endX = this._startX + Math.cos(jumpAngle) * span;
    this._endZ = this._startZ + Math.sin(jumpAngle) * span;

    this._peakH = 1.45 + Math.random() * 0.72;
    this._duration = 1.05 + Math.random() * 0.25;
    this._t = 0.0;
    this._active = true;
    this._entrySplashFired = false;
    this._fishRoot.visible = true;

    const y0 = waveField.sampleHeight(this._startX, this._startZ);
    this._spawnSplash(this._startX, y0, this._startZ, 16, 1.0);
    if (coastalAudio && coastalAudio.triggerFishSplash) {
      coastalAudio.triggerFishSplash(0.32);
    }

    // Strict cooldown: never more than once per minute (62–96s)
    this._cooldown = 62.0 + Math.random() * 34.0;
  }

  update(delta, waveField, supBoard, coastalAudio) {
    if (!waveField || !supBoard) return;

    // Sync bioluminescent bubble tint on Night Glass
    const isNightGlass = Boolean(this.settings && this.settings.selectedBreakId === 'night-glass');
    if (isNightGlass !== this._biolumBubbles) {
      this._biolumBubbles = isNightGlass;
      const col = isNightGlass ? 0x46f6ff : 0xffffff;
      this._bubbleMat.color.setHex(col);
      this._ringMat.color.setHex(col);
      this._bubbleMat.blending = isNightGlass ? THREE.AdditiveBlending : THREE.NormalBlending;
      this._ringMat.blending = isNightGlass ? THREE.AdditiveBlending : THREE.NormalBlending;
      this._bubbleMat.needsUpdate = true;
      this._ringMat.needsUpdate = true;
    }

    // Only count down & trigger while waiting out back in the lineup
    if (!this._active && supBoard.isWaitingOutBack && !supBoard.isWipedOut) {
      this._cooldown -= delta;
      if (this._cooldown <= 0.0) {
        this._startJump(waveField, supBoard, coastalAudio);
      }
    }

    if (this._active) {
      this._t += delta / this._duration;
      const u = clamp(this._t, 0.0, 1.0);

      const x = this._startX + (this._endX - this._startX) * u;
      const z = this._startZ + (this._endZ - this._startZ) * u;
      const surfY = waveField.sampleHeight(x, z);
      const arcY = 4.0 * this._peakH * u * (1.0 - u) - 0.14;
      const y = surfY + arcY;

      this._fishRoot.position.set(x, y, z);

      // Align fish smoothly along its parabolic velocity tangent
      const vx = (this._endX - this._startX) / this._duration;
      const vz = (this._endZ - this._startZ) / this._duration;
      const vy = (4.0 * this._peakH * (1.0 - 2.0 * u)) / this._duration;
      const horizSpd = Math.max(0.01, Math.hypot(vx, vz));
      const yaw = Math.atan2(vx, vz);
      const pitch = -Math.atan2(vy, horizSpd);

      this._fishRoot.rotation.order = 'YXZ';
      this._fishRoot.rotation.y = yaw;
      this._fishRoot.rotation.x = pitch;
      this._fishRoot.rotation.z = Math.sin(u * Math.PI * 3.5) * 0.14;

      // Energetic mid-air tail fin swish
      if (this._tailFin) {
        this._tailFin.rotation.y = Math.sin(u * Math.PI * 7.5) * 0.34;
      }

      if (u >= 0.96 && !this._entrySplashFired) {
        this._entrySplashFired = true;
        this._spawnSplash(x, surfY, z, 18, 1.15);
        if (coastalAudio && coastalAudio.triggerFishSplash) {
          coastalAudio.triggerFishSplash(0.40);
        }
      }

      if (this._t >= 1.04) {
        this._active = false;
        this._fishRoot.visible = false;
      }
    }

    // Update white splash bubbles
    for (let i = 0; i < this._bubbleCount; i++) {
      const b = this._bubbles[i];
      if (b.life < 1.0) {
        b.life += delta / b.maxLife;
        b.vel.y -= 7.4 * delta;
        b.pos.addScaledVector(b.vel, delta);
        const sc = Math.sin(clamp(b.life, 0.0, 1.0) * Math.PI) * b.size;
        this._dummy.position.copy(b.pos);
        this._dummy.scale.setScalar(Math.max(sc, 0.001));
      } else {
        this._dummy.position.set(0, -50, 0);
        this._dummy.scale.setScalar(0.001);
      }
      this._dummy.updateMatrix();
      this._bubbleMesh.setMatrixAt(i, this._dummy.matrix);
    }
    this._bubbleMesh.instanceMatrix.needsUpdate = true;

    // Update expanding surface foam ring
    if (this._ringLife < 1.0) {
      this._ringLife += delta * 1.15;
      const rU = clamp(this._ringLife, 0.0, 1.0);
      const surfY = waveField.sampleHeight(this._ringPos.x, this._ringPos.z);
      this._ringMesh.position.set(this._ringPos.x, surfY + 0.06, this._ringPos.z);
      this._ringMesh.scale.setScalar(0.75 + rU * 3.8);
      this._ringMat.opacity = (1.0 - rU) * 0.58;
      if (this._ringLife >= 1.0) {
        this._ringMesh.visible = false;
      }
    }
  }
}
