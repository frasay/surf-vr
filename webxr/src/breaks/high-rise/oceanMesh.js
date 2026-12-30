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
  float dist_x = abs(world_x);
  float steep = max(u_steepness, 0.8);
  float size_stretch = clamp(u_base_height / 2.60, 0.78, 2.35);

  // Living uneven 3D offshore ocean surface: 3 non-harmonic cross-swells & wind-ribs
  float ph1 = world_z * 0.092 + world_x * 0.024 - t * 0.84;
  float ph2 = world_z * 0.168 - world_x * 0.088 - t * 1.24;
  float ph3 = world_z * 0.285 + world_x * 0.145 + t * 1.62;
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

    float dz_af = z_crest - u_reef_origin.y;
    float half_spread = max(0.0, dz_af / (u_reef_slope * 1.15));

    float crest_wobble = sin(world_x * 0.055 - t * 0.42 + fi * 1.7) * 0.72;
    float wrap_offset = clamp((half_spread - dist_x) * 0.038, -4.5, 4.5) + crest_wobble;
    float local_z_crest = z_crest - wrap_offset;
    float u = world_z - local_z_crest;

    float u_scale = max(size_stretch, 1.0);
    if (u < -66.0 * u_scale || u > 56.0 * u_scale) { continue; }

    float entry_env = smoothstep(u_z_spawn + 6.0, u_z_spawn + 24.0, z_crest);
    float exit_env = 1.0 - smoothstep(u_z_fade_out - 14.0, u_z_fade_out, z_crest);
    float life_env = entry_env * exit_env;
    if (life_env <= 0.001) {
      continue;
    }

    float shoal = smoothstep(-34.0, 12.0, dz_af);

    float p = half_spread - dist_x;
    float crest_spill = smoothstep(-2.4, 7.2, p) * shoal;
    float pocket = exp(-sqr((p + 4.5) / (14.5 * size_stretch))) * shoal;
    float shoulder_env = smoothstep(-124.0, -16.0, p);

    float section_pulse = 1.0 + 0.11 * sin(world_x * 0.095 - t * 0.65 + fi * 2.1) * shoal;
    float line_amp = mix(0.54, 1.0, shoulder_env) * section_pulse;
    line_amp += 0.23 * pocket;
    line_amp = mix(line_amp, 0.80, crest_spill * 0.62);
    float wave_amp = u_base_height * mix(0.52, 1.0, shoal) * line_amp * life_env;

    float w_front = (mix(9.0, 5.6, shoal) * size_stretch) / steep;
    w_front = mix(w_front, (4.8 * size_stretch) / steep, pocket * 0.64);
    float w_back = 14.5 * size_stretch;
    float width = mix(w_back, w_front, smoothstep(-3.0, 3.0, u));

    float uw = u / width;
    float crest_bell = exp(-(uw * uw));
    float trough_depth = (0.28 + 0.10 * pocket) * clamp(steep, 1.0, 1.35);
    float ut = (u - 1.36 * w_front) / (0.86 * w_front);
    float trough = -trough_depth * shoal * exp(-(ut * ut));
    float upk = (u - 0.18 * size_stretch) / (1.85 * size_stretch / steep);
    float peak_lift = (0.18 * steep) * pocket * exp(-(upk * upk));
    float face_rib = sin(world_x * 0.24 - u * 0.36 + t * 1.4) * 0.055 * crest_bell * shoal;

    h += wave_amp * (crest_bell + trough + peak_lift) + face_rib;
    // Unified 3D Moving Reef Scoop (head-safe: full A-frame scoop <=4.0m, smoothly opens for 5.5m–8.0m swells)
    float scoop_safety = 1.0 - smoothstep(3.8, 5.2, u_base_height);
    float scoop_amp = scoop_safety * shoal * life_env * clamp(wave_amp / 2.6, 0.45, 1.36) * (0.28 + 0.72 * pocket);
    float ul = (u - 0.08 * size_stretch) / (1.55 * size_stretch / steep);
    float uf = (u - 0.60 * w_front) / (0.48 * w_front);
    float ud = (u - 1.30 * w_front) / (0.72 * w_front);
    dz_total += (exp(-(ul * ul)) * 2.08 - exp(-(uf * uf)) * 0.76 - exp(-(ud * ud)) * 0.34) * scoop_amp;

    float foam_width = (1.32 * size_stretch) / sqrt(steep);
    float ub = (u - 0.32 * size_stretch / steep) / foam_width;
    float top_band = exp(-(ub * ub));
    float spill_foam = smoothstep(-4.8, 2.0, p) * (1.0 - smoothstep(14.0, 38.0, p)) * top_band * shoal * 0.88;
    float ulace = (u - 1.05 * size_stretch / steep) / (foam_width * 1.24);
    float trail_lace = crest_spill * exp(-(ulace * ulace)) * 0.44;
    foam = max(foam, max(spill_foam, trail_lace) * life_env);

    float on_front_face = smoothstep(-1.0, 1.8, u) * (1.0 - smoothstep(w_front * 1.12, w_front * 1.88, u));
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

// Offshore — Sun-Drenched Wind-Groomed Coastal Ocean Shader:
// - 3 rotated seamless normal-map layers including anisotropic offshore wind-streaks blowing UP the face
// - Subtle shallow coastal shelf clarity near the headland transitioning to deep electric sapphire offshore
// - Two-Tone Sunlit Sky-Gradient Fresnel Reflection (warm cream-gold horizon -> crisp cerulean zenith)
// - Crisp backlit emerald-jade crests, wind-streaked sea-foam lace, and diamond afternoon sun glitter!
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
uniform vec3 u_jade_color;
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

  // 3 rotated seamless ocean normal-map tiles:
  // Layers 1-2 ride with the incoming swell; Layer 3 is anisotropic offshore wind-chatter blowing BACK up the face!
  vec2 p = v_world_pos.xz;
  vec2 uv1 = p * 0.044 + vec2(u_time * 0.014, -u_time * 0.036);
  vec2 uv2 = rot2(p, 0.7986, 0.6018) * 0.092 + vec2(-u_time * 0.022, -u_time * 0.046);   // +37 deg swell chop
  vec2 uv3 = rot2(p * vec2(1.45, 0.82), 0.8746, -0.4848) * 0.165 + vec2(u_time * 0.018, u_time * 0.115); // offshore wind streaks!

  vec3 n1 = texture2D(u_normal_map, uv1).xyz * 2.0 - 1.0;
  vec3 n2 = texture2D(u_normal_map, uv2).xyz * 2.0 - 1.0;
  vec3 n3 = texture2D(u_normal_map, uv3).xyz * 2.0 - 1.0;

  // Lively, crisp offshore wind-groomed texture (more tactile than glass-off, zero grid artifacts!)
  vec2 bump_xz = (n1.xy * 0.42 + n2.xy * 0.34 + n3.xy * 0.28 * detail_fade) * (0.40 + 0.34 * detail_fade);
  vec3 N_rip = normalize(N + vec3(bump_xz.x, 0.0, bump_xz.y));

  float ndotl = clamp(dot(N_rip, L), 0.0, 1.0);
  float ndotv = clamp(dot(N_rip, V), 0.0, 1.0);
  float fresnel = 0.022 + 0.978 * pow(1.0 - ndotv, 4.5);

  // Submerged triangular A-frame sandbar shallowest at x = 0, dropping off to deep electric sapphire on both flanks
  float dz_bed = v_world_pos.z - u_reef_origin.y;
  float half_spread_bed = max(0.0, dz_bed / (u_reef_slope * 1.15));
  float across_bed = (half_spread_bed + 6.0) - abs(v_world_pos.x);
  float shelf_mask = smoothstep(-26.0, 14.0, across_bed) * smoothstep(-30.0, 20.0, dz_bed);
  float seabed_depth = mix(14.5, 2.1, shelf_mask) + max(v_wave_height, 0.0) * 0.65;

  vec2 bed_p = p + N_rip.xz * min(seabed_depth * 0.32, 1.5);
  float bed_var = texture2D(u_normal_map, rot2(bed_p, 0.85, 0.52) * 0.048).r;
  vec3 seabed_col = mix(vec3(0.88, 0.80, 0.62), vec3(0.28, 0.36, 0.30), smoothstep(0.38, 0.68, bed_var));
  float caustics = pow(clamp(1.0 - abs(n1.x - n2.y) * 1.4, 0.0, 1.0), 3.4);
  seabed_col += vec3(0.40, 0.54, 0.45) * caustics * smoothstep(8.0, 2.2, seabed_depth) * detail_fade;

  vec3 absorb = exp(-seabed_depth * vec3(0.48, 0.15, 0.11));
  float height_grad = clamp((v_wave_height + 0.55) / max(u_base_height * 1.08, 2.7), 0.0, 1.0);
  vec3 water_body = mix(u_deep_color, u_mid_color, smoothstep(0.05, 0.72, height_grad));
  water_body = mix(water_body, u_jade_color, shelf_mask * 0.36);

  // Luminous backlit cobalt-emerald lip glow
  float back_scatter = pow(clamp(dot(V, -L + N_rip * 0.48), 0.0, 1.0), 2.4);
  float thin_crest = smoothstep(0.22, 0.94, height_grad) * (0.45 + 0.55 * v_face_energy);
  float sss = clamp(thin_crest * (0.64 + 0.56 * back_scatter), 0.0, 1.0);
  water_body = mix(water_body, u_jade_color * 1.18, sss * 0.80);

  float clarity = clamp((1.0 - fresnel) * smoothstep(11.0, 2.0, seabed_depth) * (0.40 + 0.50 * detail_fade), 0.0, 0.72);
  vec3 water_col = mix(water_body, seabed_col * absorb + water_body * (1.0 - absorb) * 0.58, clarity);

  float fluid_tone = (n1.z + n2.z) * 0.5;
  water_col *= (0.78 + 0.30 * ndotl + (fluid_tone - 0.85) * 0.26);

  // Two-Tone Sunlit Coastal Sky-Gradient Fresnel Reflection (cream-gold horizon -> vibrant cerulean zenith)
  vec3 R = reflect(-V, N_rip);
  float refl_elev = clamp(R.y, 0.0, 1.0);
  vec3 sky_refl = mix(u_sky_reflect_color, u_sky_zenith_color, pow(refl_elev, 0.52));
  vec3 col = mix(water_col, sky_refl, clamp(fresnel * 0.90, 0.0, 0.88));

  // Sparkling late-afternoon Mediterranean/Baja sun path dancing across the wind-groomed facets
  float spec_broad = pow(clamp(dot(N_rip, H), 0.0, 1.0), 30.0);
  float spec_sparkle = pow(clamp(dot(N_rip, H), 0.0, 1.0), 260.0);
  col += u_sun_color * (spec_broad * 0.34 + spec_sparkle * 1.62 * (0.45 + 0.55 * detail_fade));

  // --- Crisp Wind-Streaked Offshore Whitewater & Aerated Turquoise Boil ---
  float foam_pat = clamp(
    (n1.x * 0.32 + n2.y * 0.33 + n3.x * 0.35) * 0.55 + 0.52,
    0.0,
    1.0
  );
  float foam_val = v_foam + (foam_pat - 0.48) * 0.48;

  float aerated = smoothstep(0.16, 0.46, foam_val);
  col = mix(col, vec3(0.45, 0.84, 0.86), aerated * 0.54);

  float foam_core = smoothstep(0.42, 0.62, foam_val);
  float foam_lace = smoothstep(0.60, 0.78, foam_pat) * smoothstep(0.12, 0.42, v_foam) * 0.80;
  float total_foam = clamp(max(foam_core, foam_lace), 0.0, 1.0);
  vec3 foam_lit = mix(vec3(0.88, 0.91, 0.93), vec3(1.00, 0.98, 0.94), 0.45 + 0.55 * ndotl);
  col = mix(col, foam_lit, total_foam);

  // Crisp sunlit coastal sea-salt horizon haze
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
    this.snapStep = 2.0;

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
      u_break_dir: { value: -1.0 },
      u_base_height: { value: 2.71 },
      u_steepness: { value: 1.16 },
      u_wave_speed: { value: 6.3 },
      u_set_period: { value: 58.0 },
      u_wave_spacing: { value: 12.2 },
      u_z_spawn: { value: -86.0 },
      u_z_fade_out: { value: 340.0 },
      u_reef_origin: { value: new THREE.Vector2(24.0, -14.0) },
      u_reef_slope: { value: 0.64 },
      u_swell_amps: { value: new THREE.Vector3(0.24, 0.15, 0.085) },
      u_normal_map: { value: normalTex },
      // Bright late-afternoon coastal sun gleaming from ahead-left across the open sea
      u_sun_dir: { value: new THREE.Vector3(-0.36, 0.22, 0.906).normalize() },
      u_sun_color: { value: new THREE.Color(0xfff0cc) },
      u_deep_color: { value: new THREE.Color(0x06254a) },
      u_mid_color: { value: new THREE.Color(0x0d627d) },
      u_jade_color: { value: new THREE.Color(0x28bfa8) },
      u_sky_reflect_color: { value: new THREE.Color(0xf0dfc4) },
      u_sky_zenith_color: { value: new THREE.Color(0x3d78b0) },
      u_haze_color: { value: new THREE.Color(0xd4c3af) },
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
        const i00 = iz * (n + 1) + ix;
        const i10 = i00 + 1;
        const i01 = i00 + (n + 1);
        const i11 = i01 + 1;
        indices.push(i00, i01, i11);
        indices.push(i00, i11, i10);
      }
    }

    const geom = new THREE.BufferGeometry();
    geom.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    geom.setIndex(indices);
    geom.boundingSphere = new THREE.Sphere(new THREE.Vector3(0, 0, 0), this.halfExtent * 1.5);

    const mat = new THREE.ShaderMaterial({
      uniforms: this.uniforms,
      vertexShader: OCEAN_VERTEX_SHADER,
      fragmentShader: OCEAN_FRAGMENT_SHADER,
      side: THREE.DoubleSide,
    });

    this.mesh = new THREE.Mesh(geom, mat);
    this.mesh.frustumCulled = false;
    this.group.add(this.mesh);
  }

  _buildLipSpray() {
    // Signature Offshore Winds: long backlit plumes of mist streaming BACK off the peeling crest!
    this._sprayCount = 170;
    const geo = new THREE.IcosahedronGeometry(0.14, 0);
    const mat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.44,
      depthWrite: false,
    });
    this._sprayMesh = new THREE.InstancedMesh(geo, mat, this._sprayCount);
    this._sprayMesh.frustumCulled = false;
    this._sprayData = [];
    for (let i = 0; i < this._sprayCount; i++) {
      this._sprayData.push({
        pos: new THREE.Vector3(0, -50, 0),
        vel: new THREE.Vector3(),
        life: Math.random(),
      });
    }
    this._dummy = new THREE.Object3D();
    this.group.add(this._sprayMesh);
  }

  update(delta, followPos) {
    if (followPos) {
      const gx = Math.round(followPos.x / this.snapStep) * this.snapStep;
      const gz = Math.round(followPos.z / this.snapStep) * this.snapStep;
      this.mesh.position.set(gx, 0.0, gz);
    }

    const peelPts = this.waveField.getActivePeelPoints();
    for (let i = 0; i < this._sprayCount; i++) {
      const s = this._sprayData[i];
      s.life += delta * 0.95;
      if (s.life >= 1.0 && peelPts.length > 0) {
        const pt = peelPts[i % peelPts.length];
        s.pos.set(
          pt.x + (Math.random() - 0.5) * 6.5,
          pt.y + 0.14 + Math.random() * 0.45,
          pt.z + (Math.random() - 0.5) * 1.2
        );
        // Strong crisp offshore wind lifts & feathers mist straight BACK (-Z) off the crest!
        s.vel.set(
          (Math.random() - 0.5) * 1.8,
          2.0 + Math.random() * 2.2,
          -3.6 - Math.random() * 2.8
        );
        s.life = 0.0;
      } else {
        s.vel.y -= 4.2 * delta;
        s.pos.addScaledVector(s.vel, delta);
      }

      const scale = peelPts.length > 0 ? Math.sin(Math.min(s.life, 1.0) * Math.PI) * 1.45 : 0.001;
      this._dummy.position.copy(s.pos);
      this._dummy.scale.setScalar(Math.max(scale, 0.001));
      this._dummy.updateMatrix();
      this._sprayMesh.setMatrixAt(i, this._dummy.matrix);
    }
    this._sprayMesh.instanceMatrix.needsUpdate = true;
  }
}
