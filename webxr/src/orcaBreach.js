import * as THREE from 'three';

function clamp(v, lo, hi) {
  return Math.max(lo, Math.min(hi, v));
}

const ORCA_BREAK_IDS = new Set(['night-glass', 'arctic-drift']);

/**
 * Synchronized Pair of Breaching Orcas (Night Glass & Arctic Drift ONLY):
 * - Two custom-sculpted lofted killer whales (6.0m tall-dorsal bull + 4.7m curved-dorsal companion)
 *   with glossy jet-black backs, iconic white oval eye-patches, sweeping white bellies & flank lobes,
 *   subtle grey saddle patches, broad paddle pectorals, and animated horizontal tail flukes.
 * - Lineup-only (isWaitingOutBack), spawning 34–54m in the rider's forward sightline with the
 *   same tasteful regularity as the leaping fish (<= 1 pair breach per minute: 65–105s cooldown).
 * - Massive whitewater splash plume + expanding foam rings (bioluminescent cyan on Night Glass!)
 *   + deep oceanic breach boom via CoastalAudio.triggerOrcaSplash().
 */
export class OrcaBreacher {
  constructor(settings) {
    this.settings = settings;
    this.group = new THREE.Group();

    // Initial sighting window out back (14–22s), then strictly >= 65s (<= 1/min)
    this._cooldown = 14.0 + Math.random() * 8.0;
    this._activeBreakId = null;

    this._orcas = [
      this._createOrcaActor(1.0, true),   // Adult bull (tall dorsal)
      this._createOrcaActor(0.78, false), // Companion (swept falcate dorsal)
    ];

    this._buildSplashSystem();
  }

  _createOrcaActor(scale, isTallBull) {
    const root = new THREE.Group();
    const length = 6.0 * scale;
    const stations = 18;
    const radSegs = 16;

    const positions = [];
    const colors = [];
    const indices = [];

    const colBlack = new THREE.Color(0x0b1016);
    const colWhite = new THREE.Color(0xf4f7fa);
    const colSaddle = new THREE.Color(0x5a6875);
    const tmpCol = new THREE.Color();

    for (let i = 0; i <= stations; i++) {
      const s = i / stations; // 0 = rounded melon snout, 1 = tail fluke base
      const z = (0.5 - s) * length;

      // Authentic muscular killer-whale fusiform silhouette
      let profile;
      if (s < 0.28) {
        profile = Math.pow(Math.sin((s / 0.28) * Math.PI * 0.5), 0.62);
      } else {
        const u = (s - 0.28) / 0.72;
        profile = Math.pow(Math.cos(u * Math.PI * 0.47), 1.25);
      }
      const rx = Math.max(0.05 * scale, 0.74 * scale * profile);
      const ry = Math.max(0.06 * scale, 0.84 * scale * profile);
      const yCenter = Math.sin(s * Math.PI) * 0.14 * scale;

      for (let j = 0; j <= radSegs; j++) {
        const theta = (j / radSegs) * Math.PI * 2;
        const cosT = Math.cos(theta);
        const sinT = Math.sin(theta);
        const x = cosT * rx;
        const y = sinT * ry + yCenter;
        positions.push(x, y, z);

        // Authentic Orca markings: glossy black back, crisp white chin/belly/flank lobe, white eye-patch, grey saddle
        tmpCol.copy(colBlack);

        // Sweeping white chin & belly (bottom half)
        const bellyCut = s < 0.12 ? -0.18 : (s < 0.68 ? -0.22 : -0.58);
        if (sinT < bellyCut) {
          tmpCol.copy(colWhite);
        }

        // Iconic white rear flank lobe sweeping upward (s = 0.54..0.72)
        if (s > 0.52 && s < 0.74 && sinT > -0.35 && sinT < 0.28 && Math.abs(cosT) > 0.72) {
          tmpCol.copy(colWhite);
        }

        // Iconic white oval eye-patch on both sides of head (s = 0.11..0.22)
        if (s > 0.10 && s < 0.23 && sinT > 0.04 && sinT < 0.42 && Math.abs(cosT) > 0.76) {
          tmpCol.copy(colWhite);
        }

        // Subtle misty-grey saddle patch behind dorsal fin (s = 0.46..0.58)
        if (s > 0.46 && s < 0.58 && sinT > 0.38) {
          tmpCol.lerp(colSaddle, 0.65);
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
      roughness: 0.16,
      metalness: 0.14,
    });
    root.add(new THREE.Mesh(bodyGeo, bodyMat));

    const finMat = new THREE.MeshStandardMaterial({
      color: 0x0b1016,
      roughness: 0.20,
      metalness: 0.12,
      side: THREE.DoubleSide,
    });

    // Iconic tall Orca dorsal fin
    const dorsalShape = new THREE.Shape();
    const dH = (isTallBull ? 1.18 : 0.78) * scale;
    const dSweep = (isTallBull ? -0.18 : -0.42) * scale;
    dorsalShape.moveTo(0.46 * scale, 0);
    dorsalShape.quadraticCurveTo(0.18 * scale, dH * 0.68, dSweep, dH);
    dorsalShape.quadraticCurveTo(dSweep - 0.14 * scale, dH * 0.46, -0.44 * scale, 0);
    dorsalShape.closePath();
    const dorsalGeo = new THREE.ExtrudeGeometry(dorsalShape, {
      depth: 0.08 * scale,
      bevelEnabled: true,
      bevelThickness: 0.03 * scale,
      bevelSize: 0.025 * scale,
      bevelSegments: 2,
    });
    dorsalGeo.rotateY(Math.PI * 0.5);
    dorsalGeo.translate(-0.04 * scale, 0, 0);
    const dorsalMesh = new THREE.Mesh(dorsalGeo, finMat);
    dorsalMesh.position.set(0, 0.72 * scale, 0.25 * scale);
    root.add(dorsalMesh);

    // Broad rounded paddle-shaped pectoral flippers
    const pecShape = new THREE.Shape();
    pecShape.moveTo(0, 0);
    pecShape.bezierCurveTo(0.32 * scale, -0.35 * scale, 0.22 * scale, -1.05 * scale, -0.26 * scale, -1.12 * scale);
    pecShape.bezierCurveTo(-0.62 * scale, -1.05 * scale, -0.66 * scale, -0.42 * scale, -0.42 * scale, -0.05 * scale);
    pecShape.closePath();
    const pecGeo = new THREE.ShapeGeometry(pecShape);
    pecGeo.rotateY(Math.PI * 0.5);

    const pecL = new THREE.Mesh(pecGeo, finMat);
    pecL.position.set(0.58 * scale, -0.22 * scale, 1.05 * scale);
    pecL.rotation.z = 0.85;
    pecL.rotation.x = 0.22;

    const pecR = new THREE.Mesh(pecGeo, finMat);
    pecR.position.set(-0.58 * scale, -0.22 * scale, 1.05 * scale);
    pecR.rotation.z = -0.85;
    pecR.rotation.x = 0.22;
    root.add(pecL, pecR);

    // Wide horizontal crescent tail flukes (animated up/down)
    const flukeShape = new THREE.Shape();
    flukeShape.moveTo(0, 0.14 * scale);
    flukeShape.quadraticCurveTo(0.52 * scale, 0.04 * scale, 0.96 * scale, -0.48 * scale);
    flukeShape.quadraticCurveTo(0.38 * scale, -0.32 * scale, 0.04 * scale, -0.22 * scale);
    flukeShape.lineTo(0, -0.32 * scale);
    flukeShape.lineTo(-0.04 * scale, -0.22 * scale);
    flukeShape.quadraticCurveTo(-0.38 * scale, -0.32 * scale, -0.96 * scale, -0.48 * scale);
    flukeShape.quadraticCurveTo(-0.52 * scale, 0.04 * scale, 0, 0.14 * scale);
    flukeShape.closePath();
    const flukeGeo = new THREE.ShapeGeometry(flukeShape);
    flukeGeo.rotateX(Math.PI * 0.5);
    const tailFluke = new THREE.Mesh(flukeGeo, finMat);
    tailFluke.position.set(0, 0.02 * scale, -length * 0.49);
    root.add(tailFluke);

    root.visible = false;
    this.group.add(root);

    return {
      root,
      tailFluke,
      scale,
      active: false,
      delay: 0.0,
      t: 0.0,
      duration: 2.4,
      startX: 0,
      startZ: 0,
      endX: 0,
      endZ: 0,
      peakH: 4.5,
      rollSign: 1,
      exitFired: false,
      entryFired: false,
    };
  }

  _buildSplashSystem() {
    this._dropCount = 64;
    const geo = new THREE.IcosahedronGeometry(0.16, 1);
    this._dropMat = new THREE.MeshBasicMaterial({
      color: 0xf4f8fc,
      transparent: true,
      opacity: 0.88,
      depthWrite: false,
    });
    this._dropMesh = new THREE.InstancedMesh(geo, this._dropMat, this._dropCount);
    this._dropMesh.frustumCulled = false;
    this._drops = [];
    for (let i = 0; i < this._dropCount; i++) {
      this._drops.push({
        pos: new THREE.Vector3(),
        vel: new THREE.Vector3(),
        life: 1.0,
        maxLife: 1.4,
        size: 1.0,
      });
    }
    this._dummy = new THREE.Object3D();
    this._biolumSplash = false;
    this.group.add(this._dropMesh);

    // Two expanding white/bioluminescent foam rings (one per orca)
    this._rings = [];
    for (let i = 0; i < 2; i++) {
      const ringGeo = new THREE.RingGeometry(0.7, 1.45, 28);
      ringGeo.rotateX(-Math.PI * 0.5);
      const ringMat = new THREE.MeshBasicMaterial({
        color: 0xf4f8fc,
        transparent: true,
        opacity: 0.0,
        side: THREE.DoubleSide,
        depthWrite: false,
      });
      const mesh = new THREE.Mesh(ringGeo, ringMat);
      mesh.visible = false;
      this.group.add(mesh);
      this._rings.push({ mesh, mat: ringMat, life: 1.0, pos: new THREE.Vector3() });
    }
  }

  _spawnBreachSplash(x, y, z, ringIdx, count = 26, power = 1.0) {
    let spawned = 0;
    for (let i = 0; i < this._dropCount && spawned < count; i++) {
      const d = this._drops[i];
      if (d.life >= 0.95) {
        const ang = Math.random() * Math.PI * 2;
        const spd = (1.4 + Math.random() * 3.8) * power;
        d.pos.set(x + Math.cos(ang) * 0.7, y + 0.15, z + Math.sin(ang) * 0.7);
        d.vel.set(
          Math.cos(ang) * spd,
          (3.4 + Math.random() * 5.6) * power,
          Math.sin(ang) * spd
        );
        d.life = 0.0;
        d.maxLife = 1.05 + Math.random() * 0.70;
        d.size = (0.75 + Math.random() * 1.35) * power;
        spawned++;
      }
    }
    const r = this._rings[ringIdx % this._rings.length];
    r.pos.set(x, y + 0.08, z);
    r.life = 0.0;
    r.mesh.visible = true;
  }

  _startPairBreach(supBoard) {
    const fwd = supBoard.getForwardXZ();
    const right = supBoard.getRightXZ();

    // Spawn 34–52m ahead across the rider's forward sightline for monumental VR scale
    const distAhead = 34.0 + Math.random() * 18.0;
    const latCenter = (Math.random() - 0.5) * 26.0;
    const baseX = supBoard.position.x + fwd.x * distAhead + right.x * latCenter;
    const baseZ = supBoard.position.z + fwd.z * distAhead + right.z * latCenter;

    const dirSign = Math.random() < 0.5 ? 1 : -1;
    const jumpAngle = Math.atan2(right.z * dirSign, right.x * dirSign) + (Math.random() - 0.5) * 0.55;
    const cosA = Math.cos(jumpAngle);
    const sinA = Math.sin(jumpAngle);

    // Orca #1: Tall adult bull breaching first
    const o1 = this._orcas[0];
    o1.active = true;
    o1.delay = 0.0;
    o1.t = 0.0;
    o1.duration = 2.45;
    o1.startX = baseX;
    o1.startZ = baseZ;
    o1.endX = baseX + cosA * 12.5;
    o1.endZ = baseZ + sinA * 12.5;
    o1.peakH = 4.6 + Math.random() * 0.8;
    o1.rollSign = dirSign;
    o1.exitFired = false;
    o1.entryFired = false;
    o1.root.visible = false;

    // Orca #2: Companion breaching 0.85s later right alongside (~7.5m offset)
    const o2 = this._orcas[1];
    o2.active = true;
    o2.delay = 0.85;
    o2.t = 0.0;
    o2.duration = 2.15;
    o2.startX = baseX + fwd.x * 5.5 - right.x * dirSign * 6.0;
    o2.startZ = baseZ + fwd.z * 5.5 - right.z * dirSign * 6.0;
    o2.endX = o2.startX + cosA * 10.2;
    o2.endZ = o2.startZ + sinA * 10.2;
    o2.peakH = 3.7 + Math.random() * 0.6;
    o2.rollSign = -dirSign;
    o2.exitFired = false;
    o2.entryFired = false;
    o2.root.visible = false;

    // Strict cooldown: never more than once per minute (65–105s)
    this._cooldown = 65.0 + Math.random() * 40.0;
  }

  _resetAll() {
    for (const o of this._orcas) {
      o.active = false;
      o.root.visible = false;
    }
    for (const r of this._rings) {
      r.life = 1.0;
      r.mesh.visible = false;
    }
  }

  update(delta, waveField, supBoard, coastalAudio) {
    if (!waveField || !supBoard || !this.settings) return;

    const breakId = this.settings.selectedBreakId;
    if (breakId !== this._activeBreakId) {
      this._activeBreakId = breakId;
      this._resetAll();
      this._cooldown = 14.0 + Math.random() * 8.0;
    }

    const enabledHere = ORCA_BREAK_IDS.has(breakId);
    this.group.visible = enabledHere;
    if (!enabledHere) return;

    // Sync moonlit bioluminescent cyan splash on Night Glass
    const isNightGlass = breakId === 'night-glass';
    if (isNightGlass !== this._biolumSplash) {
      this._biolumSplash = isNightGlass;
      const col = isNightGlass ? 0x46f6ff : 0xf4f8fc;
      const blend = isNightGlass ? THREE.AdditiveBlending : THREE.NormalBlending;
      this._dropMat.color.setHex(col);
      this._dropMat.blending = blend;
      this._dropMat.needsUpdate = true;
      for (const r of this._rings) {
        r.mat.color.setHex(col);
        r.mat.blending = blend;
        r.mat.needsUpdate = true;
      }
    }

    const anyActive = this._orcas[0].active || this._orcas[1].active;
    if (!anyActive && supBoard.isWaitingOutBack && !supBoard.isWipedOut) {
      this._cooldown -= delta;
      if (this._cooldown <= 0.0) {
        this._startPairBreach(supBoard);
      }
    }

    this._orcas.forEach((o, idx) => {
      if (!o.active) return;
      if (o.delay > 0.0) {
        o.delay -= delta;
        return;
      }
      if (!o.exitFired) {
        o.exitFired = true;
        o.root.visible = true;
        const y0 = waveField.sampleHeight(o.startX, o.startZ);
        this._spawnBreachSplash(o.startX, y0, o.startZ, idx, 22, 0.85 * o.scale);
        if (coastalAudio && coastalAudio.triggerOrcaSplash) {
          coastalAudio.triggerOrcaSplash(0.55 * o.scale);
        }
      }

      o.t += delta / o.duration;
      const u = clamp(o.t, 0.0, 1.0);
      const x = o.startX + (o.endX - o.startX) * u;
      const z = o.startZ + (o.endZ - o.startZ) * u;
      const surfY = waveField.sampleHeight(x, z);
      const arcY = 4.0 * o.peakH * u * (1.0 - u) - 1.35 * o.scale;
      const y = surfY + arcY;

      o.root.position.set(x, y, z);

      const vx = (o.endX - o.startX) / o.duration;
      const vz = (o.endZ - o.startZ) / o.duration;
      const vy = (4.0 * o.peakH * (1.0 - 2.0 * u)) / o.duration;
      const horizSpd = Math.max(0.01, Math.hypot(vx, vz));

      o.root.rotation.order = 'YXZ';
      o.root.rotation.y = Math.atan2(vx, vz);
      o.root.rotation.x = -Math.atan2(vy, horizSpd);
      // Majestic breach roll showing off the iconic white belly & flank lobe at the apex
      o.root.rotation.z = Math.sin(u * Math.PI) * 0.72 * o.rollSign;

      if (o.tailFluke) {
        o.tailFluke.rotation.x = Math.sin(u * Math.PI * 5.0) * 0.28;
      }

      if (u >= 0.92 && !o.entryFired) {
        o.entryFired = true;
        this._spawnBreachSplash(x, surfY, z, idx, 32, 1.15 * o.scale);
        if (coastalAudio && coastalAudio.triggerOrcaSplash) {
          coastalAudio.triggerOrcaSplash(0.90 * o.scale);
        }
      }

      if (o.t >= 1.12) {
        o.active = false;
        o.root.visible = false;
      }
    });

    // Update splash droplets
    for (let i = 0; i < this._dropCount; i++) {
      const d = this._drops[i];
      if (d.life < 1.0) {
        d.life += delta / d.maxLife;
        d.vel.y -= 8.8 * delta;
        d.pos.addScaledVector(d.vel, delta);
        const sc = Math.sin(clamp(d.life, 0.0, 1.0) * Math.PI) * d.size;
        this._dummy.position.copy(d.pos);
        this._dummy.scale.setScalar(Math.max(sc, 0.001));
      } else {
        this._dummy.position.set(0, -60, 0);
        this._dummy.scale.setScalar(0.001);
      }
      this._dummy.updateMatrix();
      this._dropMesh.setMatrixAt(i, this._dummy.matrix);
    }
    this._dropMesh.instanceMatrix.needsUpdate = true;

    // Update expanding foam rings
    for (const r of this._rings) {
      if (r.life < 1.0) {
        r.life += delta * 0.62;
        const ru = clamp(r.life, 0.0, 1.0);
        const sy = waveField.sampleHeight(r.pos.x, r.pos.z);
        r.mesh.position.set(r.pos.x, sy + 0.09, r.pos.z);
        r.mesh.scale.setScalar(0.8 + ru * 5.2);
        r.mat.opacity = (1.0 - ru) * 0.62;
        if (r.life >= 1.0) r.mesh.visible = false;
      }
    }
  }
}
