import * as THREE from 'three';

/**
 * Photorealistic 35mm Far-Horizon Ships & Yachts (SURF VR Anthology):
 * - Lazy-loads only the active break's 35mm cutout PNG (freighter, cruising yacht, or trawler)
 * - Softly blends into each break's exact coastal sea-haze color & softens the bottom waterline
 *   so the vessel sits miles out on the open left horizon like a real 35mm photograph.
 * - Zero close-up clutter — preserves the chilled, meditative ocean vibe.
 */
const VESSEL_SPECS = {
  freighter:       { url: './ship-freighter.png',       width: 36.0, height: 9.3,  hazeMix: 0.42, speed: 0.0016, facing: -1 },
  yacht:           { url: './ship-yacht.png',           width: 10.5, height: 12.6, hazeMix: 0.30, speed: 0.0024, facing:  1 },
  cutter:          { url: './ship-cutter.png',          width: 13.7, height: 13.0, hazeMix: 0.30, speed: 0.0023, facing:  1 },
  yawl:            { url: './ship-yawl.png',            width: 16.6, height: 13.0, hazeMix: 0.28, speed: 0.0022, facing: -1 },
  'trailer-sailer':{ url: './ship-trailer-sailer.png',  width: 8.8,  height: 10.5, hazeMix: 0.26, speed: 0.0027, facing: -1 },
  trawler:         { url: './ship-trawler.png',         width: 19.9, height: 7.0,  hazeMix: 0.38, speed: 0.0018, facing: -1 },
  'fishing-launch':{ url: './ship-fishing-launch.png',  width: 16.4, height: 6.8,  hazeMix: 0.36, speed: 0.0020, facing:  1 },
  ketch:           { url: './ship-ketch.png',           width: 16.8, height: 13.0, hazeMix: 0.30, speed: 0.0022, facing:  1 },
  catamaran:       { url: './ship-catamaran.png',       width: 11.1, height: 12.8, hazeMix: 0.28, speed: 0.0025, facing: -1 },
};

const BREAK_VESSEL = {
  'glass-off':     { vessel: 'yacht',          haze: 0xe8b992 },
  'pacific-fog':   { vessel: 'freighter',      haze: 0xdecab0 },
  'offshore':      { vessel: 'trailer-sailer', haze: 0xe6dcc8 },
  'undercurrent':  { vessel: null,             haze: 0xd2ecf2 },
  'trade-wind':    { vessel: 'yawl',           haze: 0xefe2ca },
  'santa-ana':     { vessel: 'cutter',         haze: 0xedd2b0 },
  'slipstream':    { vessel: null,             haze: 0xf0d6c8 },
  'night-glass':   { vessel: null,             haze: 0x2b4560 },
  'arctic-drift':  { vessel: 'trawler',        haze: 0x5c7588 },
  'roaring-forty': { vessel: 'fishing-launch', haze: 0xd2c8b8 },
  'raglan-sleeve': { vessel: 'ketch',          haze: 0xc8c2b4 },
  'high-rise':     { vessel: 'catamaran',      haze: 0xd4c3af },
};

const VESSEL_VERTEX_SHADER = /* glsl */ `
varying vec2 v_uv;
void main() {
  v_uv = uv;
  gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
}
`;

const VESSEL_FRAGMENT_SHADER = /* glsl */ `
precision highp float;
uniform sampler2D u_map;
uniform vec3 u_haze_color;
uniform float u_haze_mix;
varying vec2 v_uv;

void main() {
  vec4 tex = texture2D(u_map, v_uv);
  if (tex.a < 0.03) discard;

  // Soft atmospheric distance haze + gentle waterline feather so the hull melts into distant swells
  float waterline = smoothstep(0.0, 0.045, v_uv.y);
  vec3 col = mix(tex.rgb, u_haze_color, u_haze_mix);
  float alpha = tex.a * waterline * 0.94;
  if (alpha < 0.02) discard;
  gl_FragColor = vec4(col, alpha);
}
`;

export class CoastalLife {
  constructor(settings) {
    this.settings = settings;
    this.group = new THREE.Group();

    this._activeBreakId = null;
    this._activeVesselKey = null;
    this._textures = {};
    this._meshes = {};
    this._shipAngle = -0.78;
    this._bobPhase = Math.random() * Math.PI * 2;
  }

  _getOrCreateVesselMesh(key) {
    if (this._meshes[key]) return this._meshes[key];
    const spec = VESSEL_SPECS[key];
    if (!spec) return null;

    let tex = this._textures[key] || null;
    if (!tex && typeof document !== 'undefined') {
      const loader = new THREE.TextureLoader();
      tex = loader.load(spec.url);
      tex.colorSpace = THREE.SRGBColorSpace;
      tex.minFilter = THREE.LinearMipmapLinearFilter;
      tex.magFilter = THREE.LinearFilter;
      tex.generateMipmaps = true;
      this._textures[key] = tex;
    }

    const geo = new THREE.PlaneGeometry(spec.width, spec.height);
    // Anchor bottom edge right at y = 0 (waterline)
    geo.translate(0, spec.height * 0.5, 0);

    const mat = new THREE.ShaderMaterial({
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      uniforms: {
        u_map: { value: tex },
        u_haze_color: { value: new THREE.Color(0xdecab0) },
        u_haze_mix: { value: spec.hazeMix },
      },
      vertexShader: VESSEL_VERTEX_SHADER,
      fragmentShader: VESSEL_FRAGMENT_SHADER,
    });

    const mesh = new THREE.Mesh(geo, mat);
    mesh.frustumCulled = false;
    mesh.renderOrder = -1;
    mesh.visible = false;
    this.group.add(mesh);
    this._meshes[key] = mesh;
    return mesh;
  }

  _syncBreak(breakId) {
    this._activeBreakId = breakId;
    const cfg = BREAK_VESSEL[breakId] || { vessel: null, haze: 0xdecab0 };
    this._activeVesselKey = cfg.vessel;

    for (const [k, m] of Object.entries(this._meshes)) {
      m.visible = false;
    }

    if (cfg.vessel) {
      const mesh = this._getOrCreateVesselMesh(cfg.vessel);
      if (mesh) {
        mesh.material.uniforms.u_haze_color.value.setHex(cfg.haze);
        mesh.visible = true;
      }
      // Start peacefully out on the open left half of the ocean
      this._shipAngle = -0.68 - Math.random() * 0.32;
    }
  }

  update(delta, waveField, supBoard) {
    if (!supBoard || !this.settings) return;

    const breakId = this.settings.selectedBreakId;
    if (breakId !== this._activeBreakId) {
      this._syncBreak(breakId);
    }

    if (!this._activeVesselKey) return;
    const mesh = this._meshes[this._activeVesselKey];
    const spec = VESSEL_SPECS[this._activeVesselKey];
    if (!mesh || !spec) return;

    this._shipAngle += delta * spec.speed * (spec.facing || 1);
    if (this._shipAngle > -0.22) this._shipAngle = -1.16;
    if (this._shipAngle < -1.16) this._shipAngle = -0.22;
    this._bobPhase += delta * 0.65;

    const dist = 290.0;
    const sx = supBoard.position.x + Math.sin(this._shipAngle) * dist;
    const sz = supBoard.position.z - Math.cos(this._shipAngle) * dist;
    mesh.position.set(sx, -0.35 + Math.sin(this._bobPhase) * 0.16, sz);
    // Face directly toward the surfer across the bay (tangent to horizon circle)
    mesh.rotation.y = -this._shipAngle;
    mesh.rotation.z = Math.sin(this._bobPhase * 0.85) * 0.018;
  }
}
