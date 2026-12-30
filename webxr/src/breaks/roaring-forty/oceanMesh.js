import * as THREE from 'three';

const OCEAN_VERTEX_SHADER = /* glsl */ `
float sqr(float x) { return x * x; }
uniform float u_time;
uniform float u_break_dir;
uniform float u_base_height;
uniform float u_steepness;
uniform float u_wave_speed;
uniform float u_set_period;
uniform float u_wave_spacing;
uniform float u_z_spawn;
uniform float u_z_fade_out;
uniform vec2 u_reef_origin;
uniform float u_reef_slope;
uniform vec3 u_swell_amps;

varying vec3 v_world_pos;
varying vec3 v_world_normal;
varying float v_foam;
varying float v_face_energy;
varying float v_wave_height;

struct OceanEval {
  vec3 pos;
  float foam;
  float face_energy;
};

OceanEval evaluate_ocean_3d(float world_x, float world_z, float t) {
  float bx = world_x * u_break_dir;
  float steep = max(u_steepness, 0.8);
  float size_stretch = clamp(u_base_height / 2.9, 0.78, 1.82);

  float ph1 = world_z * 0.086 + bx * 0.024 - t * 0.80;
  float ph2 = world_z * 0.158 - bx * 0.074 - t * 1.16;
  float ph3 = world_z * 0.248 + bx * 0.122 + t * 1.46;
  float h =
    sin(ph1) * u_swell_amps.x +
    sin(ph2) * u_swell_amps.y +
    sin(ph3) * u_swell_amps.z;

  float dz_total = 0.0;
  float foam = 0.0;
  float face_energy = 0.0;

  for (int i = 0; i < 5; i++) {
    float fi = float(i);
    float age = mod(t - fi * u_wave_spacing, u_set_period);
    float z_crest = u_z_spawn + age * u_wave_speed;

    float dz_rc = z_crest - u_reef_origin.y;
    float bombora = exp(-sqr((dz_rc - 26.0) / 28.0));
    float current_channel = exp(-sqr((dz_rc - 98.0) / 32.0));
    float inside_kelp = smoothstep(126.0, 174.0, dz_rc);
    float bx_peel = (u_reef_origin.x - 5.0) - dz_rc / u_reef_slope + 6.5 * bombora + 9.0 * current_channel - 13.0 * inside_kelp;

    float crest_wobble =
      sin(bx * 0.042 - t * 0.34 + fi * 1.8) * 0.72 +
      cos(bx * 0.095 + t * 0.26 - fi * 1.1) * 0.34;
    float wrap_offset = clamp((bx - (bx_peel - 5.0)) * 0.046, -5.2, 5.2) + crest_wobble;
    float local_z_crest = z_crest - wrap_offset;
    float u = world_z - local_z_crest;

    float u_scale = max(size_stretch, 1.0);
    if (u < -72.0 * u_scale || u > 62.0 * u_scale) { continue; }

    float entry_env = smoothstep(u_z_spawn + 6.0, u_z_spawn + 24.0, z_crest);
    float exit_env = 1.0 - smoothstep(u_z_fade_out - 14.0, u_z_fade_out, z_crest);
    float life_env = entry_env * exit_env;
    if (life_env <= 0.001) continue;

    float shoal = smoothstep(-34.0, 12.0, dz_rc);
    float p = bx - bx_peel;
    float crest_spill = smoothstep(-2.6, 8.0, p) * shoal;
    float pocket = exp(-sqr((p + 4.4) / (16.0 * size_stretch))) * shoal;
    float shoulder_env = smoothstep(-138.0, -16.0, p);

    float floor_morph = 1.0 + 0.12 * bombora - 0.10 * current_channel + 0.11 * inside_kelp;
    float section_pulse = (1.0 + 0.07 * sin(bx * 0.082 - t * 0.50 + fi * 2.1) * shoal) * floor_morph;
    float line_amp = mix(0.55, 1.0, shoulder_env) * section_pulse;
    line_amp += 0.16 * pocket;
    line_amp = mix(line_amp, 0.80, crest_spill * 0.60);
    float wave_amp = u_base_height * mix(0.50, 1.0, shoal) * line_amp * life_env;

    float floor_width_scale = 1.0 - 0.08 * bombora + 0.18 * current_channel - 0.09 * inside_kelp;
    float w_front = (mix(11.4, 7.6, shoal) * size_stretch * floor_width_scale) / steep;
    w_front = mix(w_front, (6.8 * size_stretch * floor_width_scale) / steep, pocket * 0.50);
    float w_back = 16.4 * size_stretch;
    float width = mix(w_back, w_front, smoothstep(-6.5, 6.5, u));

    float crest_bell = exp(-sqr(u / width));
    float trough_depth = 0.21 * clamp(steep, 0.94, 1.32) * (1.0 + 0.08 * bombora - 0.10 * current_channel);
    float trough = -trough_depth * shoal * exp(-sqr((u - 1.48 * w_front) / (1.05 * w_front)));
    float peak_lift = (0.10 * steep) * pocket * exp(-sqr((u - 0.30 * size_stretch) / (2.7 * size_stretch / steep)));
    float face_rib = sin(bx * 0.19 - u * 0.30 + t * 1.24) * 0.052 * crest_bell * shoal;

    h += wave_amp * (crest_bell + trough + peak_lift) + face_rib;
    dz_total += crest_bell * shoal * life_env * 0.44 * clamp(wave_amp / 2.9, 0.5, 1.6);

    float foam_width = (1.40 * size_stretch) / sqrt(steep);
    float top_band = exp(-sqr((u - 0.38 * size_stretch / steep) / foam_width));
    float spill_foam = smoothstep(-5.0, 2.0, p) * (1.0 - smoothstep(14.0, 38.0, p)) * top_band * shoal * 0.86;
    float trail_lace = crest_spill * exp(-sqr((u - 1.08 * size_stretch / steep) / (foam_width * 1.28))) * 0.44;
    foam = max(foam, max(spill_foam, trail_lace) * life_env);

    float on_front_face = smoothstep(-1.1, 1.7, u) * (1.0 - smoothstep(w_front * 1.12, w_front * 1.90, u));
    float clean_face = (1.0 - crest_spill * 0.14) * on_front_face * shoal * life_env * line_amp;
    face_energy = max(face_energy, clean_face);
  }

  OceanEval out_eval;
  out_eval.pos = vec3(world_x, h, world_z + dz_total);
  out_eval.foam = clamp(foam, 0.0, 1.0);
  out_eval.face_energy = clamp(face_energy, 0.0, 1.0);
  return out_eval;
}

void main() {
  vec4 wp = modelMatrix * vec4(position, 1.0);
  OceanEval center = evaluate_ocean_3d(wp.x, wp.z, u_time);

  const float eps = 0.26;
  vec3 p_xp = evaluate_ocean_3d(wp.x + eps, wp.z, u_time).pos;
  vec3 p_xm = evaluate_ocean_3d(wp.x - eps, wp.z, u_time).pos;
  vec3 p_zp = evaluate_ocean_3d(wp.x, wp.z + eps, u_time).pos;
  vec3 p_zm = evaluate_ocean_3d(wp.x, wp.z - eps, u_time).pos;

  vec3 dPdx = p_xp - p_xm;
  vec3 dPdz = p_zp - p_zm;
  v_world_normal = normalize(cross(dPdz, dPdx));

  v_world_pos = center.pos;
  v_foam = center.foam;
  v_face_energy = center.face_energy;
  v_wave_height = center.pos.y;

  gl_Position = projectionMatrix * viewMatrix * vec4(center.pos, 1.0);
}
`;

// Roaring Forty — Catlins Southland 46°S Electric Southern Ocean Jade & Basalt Reef Shader
// 100% unified glassy water surface with submerged basalt boulders, NZ bull kelp & storm-cleared silver-gold sunbeams
const OCEAN_FRAGMENT_SHADER = /* glsl */ `
precision highp float;
float sqr(float x) { return x * x; }

uniform float u_time;
uniform float u_break_dir;
uniform float u_base_height;
uniform vec2 u_reef_origin;
uniform float u_reef_slope;
uniform sampler2D u_normal_map;
uniform vec3 u_sun_dir;
uniform vec3 u_sun_color;
uniform vec3 u_deep_color;
uniform vec3 u_mid_color;
uniform vec3 u_kelp_emerald;
uniform vec3 u_sky_reflect_color;
uniform vec3 u_sky_zenith_color;
uniform vec3 u_haze_color;

varying vec3 v_world_pos;
varying vec3 v_world_normal;
varying float v_foam;
varying float v_face_energy;
varying float v_wave_height;

vec2 rot2(vec2 p, float c, float s) {
  return vec2(p.x * c - p.y * s, p.x * s + p.y * c);
}

void main() {
  vec3 N = gl_FrontFacing ? normalize(v_world_normal) : -normalize(v_world_normal);
  vec3 L = normalize(u_sun_dir);
  vec3 V = normalize(cameraPosition - v_world_pos);
  vec3 H = normalize(L + V);

  float dist = length(v_world_pos.xz - cameraPosition.xz);
  float detail_fade = 1.0 - smoothstep(55.0, 220.0, dist);

  // 3 rotated seamless ocean normal-map tiles groomed by crisp Sou'wester breeze & longshore drift
  vec2 p = v_world_pos.xz;
  vec2 uv1 = p * 0.039 + vec2(u_time * 0.015, -u_time * 0.032);
  vec2 uv2 = rot2(p, 0.7986, 0.6018) * 0.082 + vec2(-u_time * 0.019, -u_time * 0.042);
  vec2 uv3 = rot2(p * vec2(1.32, 0.86), 0.8746, -0.4848) * 0.172 + vec2(u_time * 0.024, u_time * 0.095);

  vec3 n1 = texture2D(u_normal_map, uv1).xyz * 2.0 - 1.0;
  vec3 n2 = texture2D(u_normal_map, uv2).xyz * 2.0 - 1.0;
  vec3 n3 = texture2D(u_normal_map, uv3).xyz * 2.0 - 1.0;

  vec2 bump_xz = (n1.xy * 0.37 + n2.xy * 0.29 + n3.xy * 0.21 * detail_fade) * (0.35 + 0.27 * detail_fade);
  vec3 N_rip = normalize(N + vec3(bump_xz.x, 0.0, bump_xz.y));

  float ndotl = clamp(dot(N_rip, L), 0.0, 1.0);
  float ndotv = clamp(dot(N_rip, V), 0.0, 1.0);
  float fresnel = 0.026 + 0.974 * pow(1.0 - ndotv, 4.3);

  // --- Catlins Basalt Bombora -> Current Channel -> Inside Bull-Kelp Reef Seabed ---
  float bx = v_world_pos.x * u_break_dir;
  float dz_bed = v_world_pos.z - u_reef_origin.y;
  float bombora = exp(-sqr((dz_bed - 26.0) / 28.0));
  float cur_ch = exp(-sqr((dz_bed - 98.0) / 32.0));
  float in_kelp = smoothstep(126.0, 174.0, dz_bed);
  float bx_shelf = (u_reef_origin.x - 5.0) - dz_bed / u_reef_slope + 6.5 * bombora + 9.0 * cur_ch - 13.0 * in_kelp;
  float shelf_mask = smoothstep(-26.0, 11.0, bx - bx_shelf) * smoothstep(-28.0, 16.0, dz_bed);
  float base_depth = mix(16.5, 1.55, shelf_mask);
  float seabed_depth = clamp(base_depth - bombora * 0.35 * shelf_mask + cur_ch * 2.6 * shelf_mask - in_kelp * 0.25 * shelf_mask, 1.15, 17.0) + max(v_wave_height, 0.0) * 0.60;

  vec2 bed_p = p + N_rip.xz * min(seabed_depth * 0.34, 1.5);
  float rock_a = texture2D(u_normal_map, rot2(bed_p, 0.88, 0.47) * 0.056).r;
  float rock_b = texture2D(u_normal_map, rot2(bed_p, 0.56, -0.83) * 0.148).g;
  vec2 kelp_uv = bed_p * 0.036 + vec2(sin(u_time * 0.55 + bed_p.y * 0.09) * 0.024, cos(u_time * 0.40) * 0.015);
  float kelp_mask = smoothstep(0.54, 0.74, texture2D(u_normal_map, kelp_uv).b) * smoothstep(7.0, 1.5, seabed_depth);

  vec3 basalt_reef = mix(vec3(0.24, 0.26, 0.26), vec3(0.08, 0.11, 0.12), smoothstep(0.32, 0.72, rock_a * 0.6 + rock_b * 0.4));
  vec3 bull_kelp = vec3(0.25, 0.22, 0.08);
  vec3 seabed_col = mix(basalt_reef, bull_kelp, kelp_mask * 0.78);

  float caustic_a = abs(n1.x - n2.y);
  float caustic_b = abs(n2.x + n3.y);
  float caustics = pow(clamp(1.0 - min(caustic_a, caustic_b) * 1.48, 0.0, 1.0), 3.8);
  seabed_col += vec3(0.34, 0.46, 0.36) * caustics * (0.38 + 0.46 * detail_fade) * smoothstep(6.2, 1.2, seabed_depth);

  // High-latitude Southern Ocean jade-slate Beer-Lambert attenuation
  vec3 absorb = exp(-seabed_depth * vec3(0.52, 0.18, 0.20));
  float height_grad = clamp((v_wave_height + 0.55) / max(u_base_height * 1.08, 2.9), 0.0, 1.0);
  vec3 water_body = mix(u_deep_color, u_mid_color, smoothstep(0.06, 0.72, height_grad));
  water_body = mix(water_body, u_kelp_emerald, shelf_mask * 0.34);

  // Backlit storm-cleared emerald-jade crest translucency
  float back_scatter = pow(clamp(dot(V, -L + N_rip * 0.48), 0.0, 1.0), 2.3);
  float thin_crest = smoothstep(0.22, 0.94, height_grad) * (0.45 + 0.55 * v_face_energy);
  float sss = clamp(thin_crest * (0.62 + 0.65 * back_scatter), 0.0, 1.0);
  vec3 sss_col = mix(u_kelp_emerald * 1.18, vec3(0.38, 0.80, 0.62), back_scatter * 0.54);
  water_body = mix(water_body, sss_col, sss * 0.80);

  float clarity = clamp((1.0 - fresnel) * smoothstep(9.0, 1.2, seabed_depth) * (0.42 + 0.48 * detail_fade), 0.0, 0.76);
  vec3 water_col = mix(water_body, seabed_col * absorb + water_body * (1.0 - absorb) * 0.56, clarity);

  float fluid_tone = (n1.z + n2.z) * 0.5;
  water_col *= (0.75 + 0.32 * ndotl + (fluid_tone - 0.85) * 0.24);

  // Two-Tone Silver-Gold Sunbeam-to-Storm-Slate Fresnel Reflection
  vec3 R = reflect(-V, N_rip);
  float refl_elev = clamp(R.y, 0.0, 1.0);
  vec3 sky_refl = mix(u_sky_reflect_color, u_sky_zenith_color, pow(refl_elev, 0.50));
  vec3 col = mix(water_col, sky_refl, clamp(fresnel * 0.92, 0.0, 0.90));

  // Blazing silver-gold storm-break glitter across the Southern Ocean swell
  float spec_broad = pow(clamp(dot(N_rip, H), 0.0, 1.0), 26.0);
  float spec_sparkle = pow(clamp(dot(N_rip, H), 0.0, 1.0), 230.0);
  col += u_sun_color * (spec_broad * 0.44 + spec_sparkle * 1.95 * (0.45 + 0.55 * detail_fade));

  // Crisp Southern Ocean whitewater & wind-whipped foam lace
  float foam_pat = clamp((n1.x * 0.34 + n2.y * 0.34 + n3.x * 0.32) * 0.55 + 0.52, 0.0, 1.0);
  float foam_val = v_foam + (foam_pat - 0.48) * 0.46;
  float aerated = smoothstep(0.16, 0.46, foam_val);
  col = mix(col, vec3(0.48, 0.76, 0.72), aerated * 0.52);

  float foam_core = smoothstep(0.42, 0.62, foam_val);
  float foam_lace = smoothstep(0.62, 0.80, foam_pat) * smoothstep(0.12, 0.42, v_foam) * 0.78;
  float total_foam = clamp(max(foam_core, foam_lace), 0.0, 1.0);
  vec3 foam_lit = mix(vec3(0.82, 0.86, 0.86), vec3(0.99, 0.96, 0.90), 0.44 + 0.56 * ndotl);
  col = mix(col, foam_lit, total_foam);

  float haze = smoothstep(135.0, 278.0, dist);
  col = mix(col, u_haze_color, haze * 0.86);

  gl_FragColor = vec4(clamp(col, 0.02, 1.0), 1.0);
}
`;

export class OceanMesh {
  constructor(waveField, settings) {
    this.waveField = waveField;
    this.settings = settings;
    this.group = new THREE.Group();
    this.gridSegments = 176;
    this.halfExtent = 280.0;
    this.snapStep = 1.0;

    let normalTex = null;
    if (typeof document !== 'undefined') {
      const loader = new THREE.TextureLoader();
      normalTex = loader.load('./ocean-normal.png');
      normalTex.wrapS = THREE.RepeatWrapping;
      normalTex.wrapT = THREE.RepeatWrapping;
      normalTex.minFilter = THREE.LinearMipmapLinearFilter;
      normalTex.magFilter = THREE.LinearFilter;
      normalTex.generateMipmaps = true;
      normalTex.anisotropy = 4;
    }

    this.uniforms = {
      u_time: { value: 0.0 },
      u_break_dir: { value: 1.0 },
      u_base_height: { value: 3.10 },
      u_steepness: { value: 1.16 },
      u_wave_speed: { value: 6.20 },
      u_set_period: { value: 66.0 },
      u_wave_spacing: { value: 13.8 },
      u_z_spawn: { value: -88.0 },
      u_z_fade_out: { value: 380.0 },
      u_reef_origin: { value: new THREE.Vector2(24.0, -14.0) },
      u_reef_slope: { value: 0.67 },
      u_swell_amps: { value: new THREE.Vector3(0.22, 0.13, 0.075) },
      u_normal_map: { value: normalTex },
      // Storm-cleared silver-gold sunbeams breaking over dark Catlins Southern Ocean jade
      u_sun_dir: { value: new THREE.Vector3(-0.56, 0.20, 0.804).normalize() },
      u_sun_color: { value: new THREE.Color(0xfff0cc) },
      u_deep_color: { value: new THREE.Color(0x061f26) },
      u_mid_color: { value: new THREE.Color(0x104a4c) },
      u_kelp_emerald: { value: new THREE.Color(0x287c64) },
      u_sky_reflect_color: { value: new THREE.Color(0xe6d4b6) },
      u_sky_zenith_color: { value: new THREE.Color(0x3a4e62) },
      u_haze_color: { value: new THREE.Color(0xd2c8b8) },
    };

    this._buildMesh();
    this._buildLipSpray();
    this.waveField.bindUniforms(this.uniforms);
  }

  _buildMesh() {
    const n = this.gridSegments;
    const count = (n + 1) * (n + 1);
    const positions = new Float32Array(count * 3);
    const indices = [];

    let ptr = 0;
    for (let iz = 0; iz <= n; iz++) {
      const tz = (iz / n) * 2.0 - 1.0;
      const z = Math.sign(tz) * Math.pow(Math.abs(tz), 1.85) * this.halfExtent;
      for (let ix = 0; ix <= n; ix++) {
        const tx = (ix / n) * 2.0 - 1.0;
        const x = Math.sign(tx) * Math.pow(Math.abs(tx), 1.85) * this.halfExtent;
        positions[ptr++] = x;
        positions[ptr++] = 0.0;
        positions[ptr++] = z;
      }
    }

    for (let iz = 0; iz < n; iz++) {
      for (let ix = 0; ix < n; ix++) {
        const a = iz * (n + 1) + ix;
        const b = a + 1;
        const c = a + (n + 1);
        const d = c + 1;
        indices.push(a, c, b, b, c, d);
      }
    }

    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geo.setIndex(indices);

    const mat = new THREE.ShaderMaterial({
      uniforms: this.uniforms,
      vertexShader: OCEAN_VERTEX_SHADER,
      fragmentShader: OCEAN_FRAGMENT_SHADER,
      side: THREE.DoubleSide,
    });

    this.mesh = new THREE.Mesh(geo, mat);
    this.mesh.frustumCulled = false;
    this.group.add(this.mesh);
  }

  _buildLipSpray() {
    // Fine offshore Sou'wester wind-mist streaming off the peeling crests
    this._sprayCount = 84;
    const geo = new THREE.IcosahedronGeometry(0.11, 0);
    const mat = new THREE.MeshBasicMaterial({
      color: 0xf8f6ef,
      transparent: true,
      opacity: 0.44,
      depthWrite: false,
    });
    this._sprayMesh = new THREE.InstancedMesh(geo, mat, this._sprayCount);
    this._sprayMesh.frustumCulled = false;
    this._sprayData = [];
    for (let i = 0; i < this._sprayCount; i++) {
      this._sprayData.push({ pos: new THREE.Vector3(0, -100, 0), vel: new THREE.Vector3(), life: Math.random() });
    }
    this._dummy = new THREE.Object3D();
    this.group.add(this._sprayMesh);
  }

  _updateLipSpray(delta) {
    const pts = this.waveField.getActivePeelPoints();
    for (let i = 0; i < this._sprayCount; i++) {
      const s = this._sprayData[i];
      s.life += delta * 1.1;
      if (s.life >= 1.0 && pts.length > 0) {
        const p = pts[i % pts.length];
        const sx = p.x + (Math.random() - 0.5) * 6.0;
        const sz = p.z + (Math.random() - 0.5) * 2.4;
        const sy = this.waveField.sampleHeight(sx, sz) + 0.15;
        s.pos.set(sx, sy, sz);
        // Offshore Sou'wester wind-plume streaming back off the crest
        s.vel.set((Math.random() - 0.5) * 1.2, 1.4 + Math.random() * 1.6, -2.4 - Math.random() * 1.8);
        s.life = 0.0;
      } else {
        s.vel.y -= 3.8 * delta;
        s.pos.addScaledVector(s.vel, delta);
      }
      const sc = pts.length > 0 ? Math.sin(Math.min(s.life, 1.0) * Math.PI) * 1.65 : 0.001;
      this._dummy.position.copy(s.pos);
      this._dummy.scale.setScalar(Math.max(sc, 0.001));
      this._dummy.updateMatrix();
      this._sprayMesh.setMatrixAt(i, this._dummy.matrix);
    }
    this._sprayMesh.instanceMatrix.needsUpdate = true;
  }

  update(delta, followPos = null) {
    if (followPos && this.mesh) {
      const sx = Math.round(followPos.x / this.snapStep) * this.snapStep;
      const sz = Math.round(followPos.z / this.snapStep) * this.snapStep;
      this.mesh.position.set(sx, 0.0, sz);
    }
    this._updateLipSpray(delta);
  }
}
