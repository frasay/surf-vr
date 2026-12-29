import * as THREE from 'three';

function clamp(v, lo, hi) {
  return Math.max(lo, Math.min(hi, v));
}

/**
 * Location-curated coastal wildlife & far-horizon vessels for SURF VR:
 *  - dolphins: traveling pod of 3 dolphins doing smooth partial-surface breathing arcs
 *    (only their glossy arched backs & curved dorsal fins glide ~0.55m above the swell)
 *  - skimBirds: 'albatross' (long-winged Southern/North Atlantic wave-trough gliders)
 *    or 'pelican' (tight single-file line of 4 coastal pelicans skimming above the swell)
 *  - ship: 'freighter' | 'sailboat' | 'trawler' | null — atmospheric hazy silhouette
 *    miles out on the open left horizon (r ~ 275m), creeping glacially across the bay
 */
const LOCATION_LIFE = {
  'glass-off':     { dolphins: true,  skimBirds: 'pelican',   ship: 'sailboat',  haze: 0xe8b992 },
  'pacific-fog':   { dolphins: false, skimBirds: 'albatross', ship: 'freighter', haze: 0xdecab0 },
  'offshore':      { dolphins: true,  skimBirds: 'pelican',   ship: 'sailboat',  haze: 0xe6dcc8 },
  'undercurrent':  { dolphins: true,  skimBirds: null,        ship: null,        haze: 0xd2ecf2 },
  'trade-wind':    { dolphins: true,  skimBirds: 'pelican',   ship: 'sailboat',  haze: 0xefe2ca },
  'santa-ana':     { dolphins: true,  skimBirds: 'pelican',   ship: 'sailboat',  haze: 0xedd2b0 },
  'slipstream':    { dolphins: true,  skimBirds: 'pelican',   ship: null,        haze: 0xf0d6c8 },
  'night-glass':   { dolphins: false, skimBirds: null,        ship: null,        haze: 0x2b4560 },
  'arctic-drift':  { dolphins: false, skimBirds: 'albatross', ship: 'trawler',   haze: 0x5c7588 },
  'roaring-forty': { dolphins: true,  skimBirds: 'albatross', ship: 'trawler',   haze: 0xd2c8b8 },
};

export class CoastalLife {
  constructor(settings) {
    this.settings = settings;
    this.group = new THREE.Group();
    this._activeBreakId = null;
    this._cfg = LOCATION_LIFE['glass-off'];

    // 1. Traveling Pod of 3 Partial-Surfacing Dolphins
    this._dolphinGroup = new THREE.Group();
    this._dolphins = [
      this._buildDolphinActor(1.00, 0.0, 0.0, 0.0),
      this._buildDolphinActor(0.88, -2.4, 2.2, 0.35),
      this._buildDolphinActor(0.82, -4.6, -1.8, 0.72),
    ];
    this._dolphinActive = false;
    this._dolphinTimer = 0.0;
    this._dolphinDuration = 12.0; // 3 graceful partial-surface breathing arcs across the lineup
    this._dolphinCooldown = 16.0 + Math.random() * 10.0;
    this._podOrigin = new THREE.Vector3();
    this._podDir = new THREE.Vector3(1, 0, 0);
    this._buildDolphinSpray();
    this.group.add(this._dolphinGroup);

    // 2. Low-Skimming Albatross / Pelican Formation (contour-hugging above wave troughs)
    this._skimGroup = new THREE.Group();
    this._albatrosses = [
      this._buildSkimBird('albatross', 0.0, 0.0, 0.0),
      this._buildSkimBird('albatross', -6.5, 4.2, 1.4),
    ];
    this._pelicans = [
      this._buildSkimBird('pelican', 0.0, 0.0, 0.0),
      this._buildSkimBird('pelican', -2.6, 1.1, 0.55),
      this._buildSkimBird('pelican', -5.2, 2.2, 1.10),
      this._buildSkimBird('pelican', -7.8, 3.3, 1.65),
    ];
    this._skimPhase = Math.random() * Math.PI * 2;
    this.group.add(this._skimGroup);

    // 3. Far-Horizon Ship / Sailboat Silhouette (infinity-locked on open left sea, miles away in mist)
    this._shipGroup = new THREE.Group();
    this._ships = {
      freighter: this._buildFreighterMesh(),
      sailboat: this._buildSailboatMesh(),
      trawler: this._buildTrawlerMesh(),
    };
    for (const m of Object.values(this._ships)) {
      m.visible = false;
      this._shipGroup.add(m);
    }
    this._shipAngle = -0.78; // Open left half of the ocean!
    this.group.add(this._shipGroup);
  }

  // --- 1. DOLPHIN POD (Partial-Surface Back + Curved Dorsal Fin) ---
  _buildDolphinActor(scale, lagBack, latOff, phaseOff) {
    const root = new THREE.Group();
    const length = 2.45 * scale;
    const stations = 14;
    const radSegs = 12;
    const positions = [];
    const colors = [];
    const indices = [];

    const colBack = new THREE.Color(0x3a4b59);  // Wet slate-grey dolphin back
    const colFlank = new THREE.Color(0x7c8e9c); // Soft silver-grey flank
    const colBelly = new THREE.Color(0xdce5ec); // Pale belly
    const tmp = new THREE.Color();

    for (let i = 0; i <= stations; i++) {
      const s = i / stations;
      const z = (0.5 - s) * length;
      let profile;
      if (s < 0.34) {
        profile = Math.pow(Math.sin((s / 0.34) * Math.PI * 0.5), 0.78);
      } else {
        const u = (s - 0.34) / 0.66;
        profile = Math.pow(Math.cos(u * Math.PI * 0.46), 1.3);
      }
      const rx = Math.max(0.025 * scale, 0.25 * scale * profile);
      const ry = Math.max(0.03 * scale, 0.29 * scale * profile);
      // Graceful arched spine so partial surfacing shows a sleek curved back
      const archY = Math.sin(s * Math.PI) * 0.14 * scale;

      for (let j = 0; j <= radSegs; j++) {
        const theta = (j / radSegs) * Math.PI * 2;
        const sinT = Math.sin(theta);
        positions.push(Math.cos(theta) * rx, sinT * ry + archY, z);
        if (sinT > 0.0) tmp.copy(colFlank).lerp(colBack, Math.pow(sinT, 0.75));
        else tmp.copy(colFlank).lerp(colBelly, Math.pow(-sinT, 0.8));
        colors.push(tmp.r, tmp.g, tmp.b);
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

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geo.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
    geo.setIndex(indices);
    geo.computeVertexNormals();

    const mat = new THREE.MeshStandardMaterial({
      vertexColors: true,
      roughness: 0.14,
      metalness: 0.22,
    });
    root.add(new THREE.Mesh(geo, mat));

    // Classic curved falcate dolphin dorsal fin
    const finShape = new THREE.Shape();
    finShape.moveTo(0.22 * scale, 0);
    finShape.quadraticCurveTo(0.06 * scale, 0.28 * scale, -0.20 * scale, 0.34 * scale);
    finShape.quadraticCurveTo(-0.12 * scale, 0.14 * scale, -0.22 * scale, 0);
    finShape.closePath();
    const finGeo = new THREE.ExtrudeGeometry(finShape, {
      depth: 0.032 * scale,
      bevelEnabled: true,
      bevelThickness: 0.012 * scale,
      bevelSize: 0.01 * scale,
      bevelSegments: 2,
    });
    finGeo.rotateY(Math.PI * 0.5);
    finGeo.translate(-0.016 * scale, 0, 0);
    const finMat = new THREE.MeshStandardMaterial({ color: 0x334452, roughness: 0.16, metalness: 0.20 });
    const dorsal = new THREE.Mesh(finGeo, finMat);
    dorsal.position.set(0, 0.36 * scale, 0.06 * scale);
    root.add(dorsal);

    root.visible = false;
    this._dolphinGroup.add(root);
    return { root, scale, lagBack, latOff, phaseOff, lastArcIdx: -1 };
  }

  _buildDolphinSpray() {
    this._dSprayCount = 30;
    const geo = new THREE.IcosahedronGeometry(0.065, 1);
    const mat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.78,
      depthWrite: false,
    });
    this._dSprayMesh = new THREE.InstancedMesh(geo, mat, this._dSprayCount);
    this._dSprayMesh.frustumCulled = false;
    this._dDrops = [];
    for (let i = 0; i < this._dSprayCount; i++) {
      this._dDrops.push({ pos: new THREE.Vector3(), vel: new THREE.Vector3(), life: 1.0, maxLife: 0.7 });
    }
    this._dummy = new THREE.Object3D();
    this._dolphinGroup.add(this._dSprayMesh);
  }

  _spawnDolphinBreathMist(x, y, z) {
    let spawned = 0;
    for (let i = 0; i < this._dSprayCount && spawned < 6; i++) {
      const d = this._dDrops[i];
      if (d.life >= 0.95) {
        const ang = Math.random() * Math.PI * 2;
        d.pos.set(x + Math.cos(ang) * 0.15, y + 0.10, z + Math.sin(ang) * 0.15);
        d.vel.set(Math.cos(ang) * 0.45, 1.1 + Math.random() * 0.9, Math.sin(ang) * 0.45);
        d.life = 0.0;
        d.maxLife = 0.55 + Math.random() * 0.25;
        spawned++;
      }
    }
  }

  // --- 2. LOW-SKIMMING ALBATROSS / PELICAN FORMATION ---
  _buildSkimBird(kind, lagBack, latOff, flapOffset) {
    const root = new THREE.Group();
    const isAlb = kind === 'albatross';
    const bodyCol = isAlb ? 0xf5f5f0 : 0x6c5e52;
    const wingCol = isAlb ? 0x262c32 : 0x584c42;

    const bodyMat = new THREE.MeshStandardMaterial({ color: bodyCol, roughness: 0.65 });
    const wingMat = new THREE.MeshStandardMaterial({ color: wingCol, roughness: 0.62, side: THREE.DoubleSide });

    // Sleek sculpted bird fuselage
    const body = new THREE.Mesh(new THREE.CapsuleGeometry(isAlb ? 0.10 : 0.11, isAlb ? 0.46 : 0.40, 4, 8), bodyMat);
    body.rotation.x = Math.PI * 0.5;
    root.add(body);

    // Signature bill (long golden-brown pelican bill or pale albatross bill)
    const bill = new THREE.Mesh(
      new THREE.ConeGeometry(isAlb ? 0.03 : 0.042, isAlb ? 0.16 : 0.28, 6),
      new THREE.MeshStandardMaterial({ color: isAlb ? 0xe0c898 : 0xb88b4a, roughness: 0.5 })
    );
    bill.rotation.x = Math.PI * 0.5;
    bill.position.set(0, -0.01, isAlb ? 0.34 : 0.36);
    root.add(bill);

    // Sculpted swept wings (long narrow 2.6m albatross wings vs broader 1.8m pelican wings)
    const span = isAlb ? 1.32 : 0.92;
    const chord = isAlb ? 0.20 : 0.28;
    const wingShape = new THREE.Shape();
    wingShape.moveTo(0, chord * 0.45);
    wingShape.quadraticCurveTo(span * 0.45, chord * 0.55, span, -chord * 0.10);
    wingShape.quadraticCurveTo(span * 0.55, -chord * 0.45, 0, -chord * 0.38);
    wingShape.closePath();

    const leftWingGeo = new THREE.ShapeGeometry(wingShape);
    leftWingGeo.rotateX(-Math.PI * 0.5);
    const wingL = new THREE.Mesh(leftWingGeo, wingMat);
    wingL.position.set(0.06, 0.03, 0.02);

    const rightWingGeo = leftWingGeo.clone();
    rightWingGeo.scale(-1, 1, 1);
    const wingR = new THREE.Mesh(rightWingGeo, wingMat);
    wingR.position.set(-0.06, 0.03, 0.02);

    root.add(wingL, wingR);
    root.visible = false;
    this._skimGroup.add(root);

    return { root, wingL, wingR, lagBack, latOff, flapOffset, isAlb };
  }

  // --- 3. FAR-HORIZON VESSELS (Haze-blended silhouettes miles out on open left sea) ---
  _makeHazeMat(hex, opacity = 0.72) {
    return new THREE.MeshBasicMaterial({
      color: hex,
      transparent: true,
      opacity,
      depthWrite: false,
    });
  }

  _buildFreighterMesh() {
    const g = new THREE.Group();
    const hullMat = this._makeHazeMat(0x4a5258, 0.68);
    const stackMat = this._makeHazeMat(0x78544a, 0.66);
    const superMat = this._makeHazeMat(0xb8b2a6, 0.65);

    const hull = new THREE.Mesh(new THREE.BoxGeometry(22.0, 2.4, 3.8), hullMat);
    hull.position.set(0, 1.0, 0);
    const bridge = new THREE.Mesh(new THREE.BoxGeometry(3.4, 4.4, 3.2), superMat);
    bridge.position.set(-6.5, 4.0, 0);
    const containers1 = new THREE.Mesh(new THREE.BoxGeometry(10.5, 2.2, 3.2), stackMat);
    containers1.position.set(2.2, 3.0, 0);
    const funnel = new THREE.Mesh(new THREE.BoxGeometry(1.1, 1.8, 1.1), hullMat);
    funnel.position.set(-7.2, 6.8, 0);

    g.add(hull, bridge, containers1, funnel);
    return g;
  }

  _buildSailboatMesh() {
    const g = new THREE.Group();
    const hullMat = this._makeHazeMat(0x5a6268, 0.64);
    const sailMat = this._makeHazeMat(0xf4efe4, 0.72);

    const hull = new THREE.Mesh(new THREE.BoxGeometry(5.6, 0.9, 1.4), hullMat);
    hull.position.set(0, 0.45, 0);

    const mainShape = new THREE.Shape();
    mainShape.moveTo(0, 0);
    mainShape.lineTo(0, 7.6);
    mainShape.quadraticCurveTo(1.8, 3.6, 3.0, 0);
    mainShape.closePath();
    const mainSail = new THREE.Mesh(new THREE.ShapeGeometry(mainShape), sailMat);
    mainSail.material.side = THREE.DoubleSide;
    mainSail.position.set(-0.3, 1.0, 0);

    const jibShape = new THREE.Shape();
    jibShape.moveTo(0, 0);
    jibShape.lineTo(0, 6.4);
    jibShape.lineTo(-2.1, 0);
    jibShape.closePath();
    const jibSail = new THREE.Mesh(new THREE.ShapeGeometry(jibShape), sailMat);
    jibSail.position.set(-0.55, 1.0, 0);

    g.add(hull, mainSail, jibSail);
    return g;
  }

  _buildTrawlerMesh() {
    const g = new THREE.Group();
    const hullMat = this._makeHazeMat(0x3a464e, 0.70);
    const cabinMat = this._makeHazeMat(0xc4bfb2, 0.66);

    const hull = new THREE.Mesh(new THREE.BoxGeometry(11.0, 1.9, 2.8), hullMat);
    hull.position.set(0, 0.85, 0);
    const wheelhouse = new THREE.Mesh(new THREE.BoxGeometry(3.2, 2.8, 2.2), cabinMat);
    wheelhouse.position.set(1.2, 3.0, 0);
    const mast = new THREE.Mesh(new THREE.CylinderGeometry(0.10, 0.14, 5.2, 6), hullMat);
    mast.position.set(-1.5, 4.2, 0);

    g.add(hull, wheelhouse, mast);
    return g;
  }

  _syncBreakConfig(breakId) {
    this._activeBreakId = breakId;
    this._cfg = LOCATION_LIFE[breakId] || LOCATION_LIFE['glass-off'];

    // Reset dolphin pod
    this._dolphinActive = false;
    this._dolphinCooldown = 16.0 + Math.random() * 10.0;
    for (const d of this._dolphins) d.root.visible = false;

    // Toggle albatross vs pelican skimming formation
    const birdKind = this._cfg.skimBirds;
    for (const b of this._albatrosses) b.root.visible = birdKind === 'albatross';
    for (const b of this._pelicans) b.root.visible = birdKind === 'pelican';

    // Toggle far-horizon ship & tint subtly toward this break's sea haze
    const shipKind = this._cfg.ship;
    const hazeCol = new THREE.Color(this._cfg.haze);
    for (const [k, mesh] of Object.entries(this._ships)) {
      mesh.visible = k === shipKind;
      if (mesh.visible) {
        mesh.traverse((c) => {
          if (c.isMesh && c.material && c.material.color) {
            c.material.color.lerp(hazeCol, 0.22);
          }
        });
      }
    }
    this._shipAngle = -0.78 - Math.random() * 0.25;
  }

  _startDolphinPod(supBoard) {
    const fwd = supBoard.getForwardXZ();
    const right = supBoard.getRightXZ();
    const distAhead = 22.0 + Math.random() * 16.0;
    const sideDir = Math.random() < 0.5 ? 1 : -1;

    this._podOrigin.set(
      supBoard.position.x + fwd.x * distAhead - right.x * sideDir * 18.0,
      0,
      supBoard.position.z + fwd.z * distAhead - right.z * sideDir * 18.0
    );
    this._podDir.set(right.x * sideDir, 0, right.z * sideDir).normalize();

    this._dolphinActive = true;
    this._dolphinTimer = 0.0;
    for (const d of this._dolphins) {
      d.lastArcIdx = -1;
      d.root.visible = true;
    }
    // Strictly <= 1 pod sighting per minute (68–110s cooldown)
    this._dolphinCooldown = 68.0 + Math.random() * 42.0;
  }

  update(delta, waveField, supBoard) {
    if (!waveField || !supBoard || !this.settings) return;

    const breakId = this.settings.selectedBreakId;
    if (breakId !== this._activeBreakId) {
      this._syncBreakConfig(breakId);
    }

    // --- 1. Update Traveling Dolphin Pod (Partial-Surface Breathing Arcs) ---
    if (this._cfg.dolphins) {
      if (!this._dolphinActive && supBoard.isWaitingOutBack && !supBoard.isWipedOut) {
        this._dolphinCooldown -= delta;
        if (this._dolphinCooldown <= 0.0) {
          this._startDolphinPod(supBoard);
        }
      }

      if (this._dolphinActive) {
        this._dolphinTimer += delta;
        const speed = 3.6;
        const travel = this._dolphinTimer * speed;
        const perpX = -this._podDir.z;
        const perpZ = this._podDir.x;
        const yaw = Math.atan2(this._podDir.x, this._podDir.z);

        for (const d of this._dolphins) {
          const along = travel + d.lagBack;
          const x = this._podOrigin.x + this._podDir.x * along + perpX * d.latOff;
          const z = this._podOrigin.z + this._podDir.z * along + perpZ * d.latOff;
          const surfY = waveField.sampleHeight(x, z);

          // Rhythmic 3.2s breathing cycle: sleek curved back rises ~0.46m above swell, slips cleanly under
          const cycle = (this._dolphinTimer - d.phaseOff) / 3.1;
          const frac = cycle - Math.floor(cycle);
          const arcIdx = Math.floor(cycle);

          // Only visible for 3 graceful surface arcs (cycles 0, 1, 2)
          if (cycle >= 0.0 && cycle < 3.0) {
            const subY = Math.sin(frac * Math.PI * 2.0) * 0.62 - 0.16;
            d.root.visible = subY > -0.68;
            d.root.position.set(x, surfY + subY, z);
            d.root.rotation.order = 'YXZ';
            d.root.rotation.y = yaw;
            // Pitch nose slightly up on emergence, smoothly down on submergence
            d.root.rotation.x = -Math.cos(frac * Math.PI * 2.0) * 0.34;
            d.root.rotation.z = 0.0;

            if (frac > 0.18 && frac < 0.28 && d.lastArcIdx !== arcIdx) {
              d.lastArcIdx = arcIdx;
              this._spawnDolphinBreathMist(x, surfY, z);
            }
          } else {
            d.root.visible = false;
          }
        }

        if (this._dolphinTimer > this._dolphinDuration) {
          this._dolphinActive = false;
          for (const d of this._dolphins) d.root.visible = false;
        }
      }

      for (let i = 0; i < this._dSprayCount; i++) {
        const drop = this._dDrops[i];
        if (drop.life < 1.0) {
          drop.life += delta / drop.maxLife;
          drop.vel.y -= 5.8 * delta;
          drop.pos.addScaledVector(drop.vel, delta);
          const sc = Math.sin(clamp(drop.life, 0.0, 1.0) * Math.PI) * 0.9;
          this._dummy.position.copy(drop.pos);
          this._dummy.scale.setScalar(Math.max(sc, 0.001));
        } else {
          this._dummy.position.set(0, -50, 0);
          this._dummy.scale.setScalar(0.001);
        }
        this._dummy.updateMatrix();
        this._dSprayMesh.setMatrixAt(i, this._dummy.matrix);
      }
      this._dSprayMesh.instanceMatrix.needsUpdate = true;
    }

    // --- 2. Update Low-Skimming Albatross / Pelican Formation ---
    const activeBirds = this._cfg.skimBirds === 'albatross'
      ? this._albatrosses
      : (this._cfg.skimBirds === 'pelican' ? this._pelicans : null);

    if (activeBirds) {
      this._skimPhase += delta * 0.18;
      // Wide elliptical glide sweeping out ahead of the surfer (18–38m ahead), hugging the troughs!
      const cx = supBoard.position.x + Math.sin(this._skimPhase) * 34.0;
      const cz = supBoard.position.z - 26.0 + Math.cos(this._skimPhase) * 14.0;
      const vx = Math.cos(this._skimPhase) * 34.0 * 0.18;
      const vz = -Math.sin(this._skimPhase) * 14.0 * 0.18;
      const spd = Math.max(0.01, Math.hypot(vx, vz));
      const dirX = vx / spd;
      const dirZ = vz / spd;
      const perpX = -dirZ;
      const perpZ = dirX;
      const yaw = Math.atan2(dirX, dirZ);

      const t = waveField.simTime;
      for (const b of activeBirds) {
        const bx = cx + dirX * b.lagBack + perpX * b.latOff;
        const bz = cz + dirZ * b.lagBack + perpZ * b.latOff;
        const waveY = waveField.sampleHeight(bx, bz);
        // Albatross glides effortlessly 1.3–2.2m above troughs; Pelicans skim 0.9–1.5m in tight single-file!
        const alt = b.isAlb
          ? 1.55 + Math.sin(t * 0.65 + b.flapOffset) * 0.48
          : 1.05 + Math.sin(t * 0.95 + b.flapOffset) * 0.25;

        b.root.position.set(bx, waveY + alt, bz);
        b.root.rotation.order = 'YXZ';
        b.root.rotation.y = yaw;
        // Dynamic soaring bank angle on albatrosses!
        b.root.rotation.z = b.isAlb
          ? Math.sin(this._skimPhase + b.flapOffset) * 0.38
          : Math.sin(this._skimPhase) * 0.14;

        // Mostly effortless gliding with occasional slow synchronized wingbeats
        const flapEnv = Math.max(0.0, Math.sin(t * 0.45 + b.flapOffset));
        const flap = Math.sin(t * (b.isAlb ? 3.2 : 4.4) + b.flapOffset) * (b.isAlb ? 0.22 : 0.34) * flapEnv;
        b.wingL.rotation.z = flap;
        b.wingR.rotation.z = -flap;
      }
    }

    // --- 3. Update Far-Horizon Ship / Sailboat (Infinity-locked on open left horizon) ---
    if (this._cfg.ship) {
      const shipMesh = this._ships[this._cfg.ship];
      if (shipMesh) {
        // Glacial authentic movement across the distant left horizon
        this._shipAngle += delta * 0.0022;
        if (this._shipAngle > -0.25) this._shipAngle = -1.18;
        const dist = 285.0;
        const sx = supBoard.position.x + Math.sin(this._shipAngle) * dist;
        const sz = supBoard.position.z - Math.cos(this._shipAngle) * dist;
        shipMesh.position.set(sx, 0.2, sz);
        // Orient broadside along the horizon path
        shipMesh.rotation.y = -this._shipAngle;
      }
    }
  }
}
