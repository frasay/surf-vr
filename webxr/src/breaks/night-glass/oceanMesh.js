import * as THREE from 'three';

const OCEAN_VERTEX_SHADER = /* glsl */ `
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
  float size_stretch = clamp(u_base_height / 2.6, 0.78, 2.55);

  float ph1 = world_z * 0.082 + bx * 0.016 - t * 0.70;
  float ph2 = world_z * 0.148 - bx * 0.062 - t * 1.02;
  float ph3 = world_z * 0.230 + bx * 0.105 + t * 1.28;
  float h =
    sin(ph1) * u_swell_amps.x +
    sin(ph2) * u_swell_amps.y +
    sin(ph3) * u_swell_amps.z;

  float dz_total = 0.0;
  float foam = 0.0;
  float face_energy = 0.0;

  float lambda_z = u_wave_speed * u_wave_spacing;
  float k_base = floor((world_z - t * u_wave_speed) / lambda_z + 0.5);

  for (int dk = -2; dk <= 2; dk++) {
    float k = k_base + float(dk);
    float fi = mod(k, 4.0);
    float z_crest = k * lambda_z + t * u_wave_speed;

    float bx_peel = (u_reef_origin.x - 5.0) - (z_crest - u_reef_origin.y) / u_reef_slope;
    float crest_wobble = sin(bx * 0.042 - t * 0.30 + fi * 1.8) * 0.60;
    float wrap_offset = clamp((bx - (bx_peel - 5.0)) * 0.040, -4.5, 4.5) + crest_wobble;
    float local_z_crest = z_crest - wrap_offset;
    float u = world_z - local_z_crest;

    float u_scale = max(size_stretch, 1.0);
    if (u < -72.0 * u_scale || u > 64.0 * u_scale) { continue; }

    float life_env = 1.0;
    float shoal = 1.0;
    float p = bx - bx_peel;
    float crest_spill = smoothstep(-3.0, 8.2, p) * shoal;
    float p_norm = (p + 5.0) / (16.5 * size_stretch);
    float pocket = exp(-(p_norm * p_norm)) * shoal;
    float shoulder_env = smoothstep(-148.0, -18.0, p);

    float section_pulse = 1.0 + 0.07 * sin(bx * 0.075 - t * 0.45 + fi * 2.1) * shoal;
    float line_amp = mix(0.56, 1.0, shoulder_env) * section_pulse;
    line_amp += 0.16 * pocket;
    line_amp = mix(line_amp, 0.84, crest_spill * 0.58);
    float wave_amp = u_base_height * line_amp * life_env;

    float w_front = (7.4 * size_stretch) / steep;
    w_front = mix(w_front, (6.8 * size_stretch) / steep, pocket * 0.48);
    float w_back = 16.2 * size_stretch;
    float width = mix(w_back, w_front, smoothstep(-3.6, 3.6, u));

    float u_norm = u / width;
    float crest_bell = exp(-(u_norm * u_norm));
    float trough_depth = 0.18 * clamp(steep, 0.92, 1.32);
    float t_norm = (u - 1.50 * w_front) / (0.98 * w_front);
    float trough = -trough_depth * shoal * exp(-(t_norm * t_norm));
    float pk_norm = (u - 0.26 * size_stretch) / (2.3 * size_stretch / steep);
    float peak_lift = (0.09 * steep) * pocket * exp(-(pk_norm * pk_norm));

    h += wave_amp * (crest_bell + trough + peak_lift);
    dz_total += crest_bell * shoal * life_env * 0.38 * clamp(wave_amp / 2.6, 0.5, 1.6);

    float foam_width = (1.44 * size_stretch) / sqrt(steep);
    float tb_norm = (u - 0.40 * size_stretch / steep) / foam_width;
    float top_band = exp(-(tb_norm * tb_norm));
    float spill_foam = smoothstep(-5.2, 2.2, p) * (1.0 - smoothstep(14.0, 38.0, p)) * top_band * shoal * 0.80;
    float tl_norm = (u - 1.12 * size_stretch / steep) / (foam_width * 1.30);
    float trail_lace = crest_spill * exp(-(tl_norm * tl_norm)) * 0.38;
    foam = max(foam, max(spill_foam, trail_lace) * life_env);

    float on_front_face = smoothstep(-1.2, 1.9, u) * (1.0 - smoothstep(w_front * 1.16, w_front * 1.96, u));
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

// Night Glass — Deep Indigo Twilight & Silver Moonrise Mirror-Glass Ocean Shader:
// - Dark mirror-glass swells reflecting silvery twilight horizon & midnight indigo zenith
// - Shimmering silver moonlight glitter path + subtle bioluminescent pale-cyan lip foam glints!
const OCEAN_FRAGMENT_SHADER = /* glsl */ `
precision highp float;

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
uniform vec3 u_moon_teal;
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
  float detail_fade = 1.0 - smoothstep(55.0, 225.0, dist);

  // Ultra-silky midnight mirror-glass normal tiles
  vec2 p = v_world_pos.xz;
  vec2 uv1 = p * 0.034 + vec2(u_time * 0.009, -u_time * 0.022);
  vec2 uv2 = rot2(p, 0.7986, 0.6018) * 0.070 + vec2(-u_time * 0.013, -u_time * 0.030);
  vec2 uv3 = rot2(p, 0.8746, -0.4848) * 0.155 + vec2(u_time * 0.016, -u_time * 0.046);

  vec3 n1 = texture2D(u_normal_map, uv1).xyz * 2.0 - 1.0;
  vec3 n2 = texture2D(u_normal_map, uv2).xyz * 2.0 - 1.0;
  vec3 n3 = texture2D(u_normal_map, uv3).xyz * 2.0 - 1.0;

  vec2 bump_xz = (n1.xy * 0.34 + n2.xy * 0.25 + n3.xy * 0.15 * detail_fade) * (0.26 + 0.22 * detail_fade);
  vec3 N_rip = normalize(N + vec3(bump_xz.x, 0.0, bump_xz.y));

  float ndotl = clamp(dot(N_rip, L), 0.0, 1.0);
  float ndotv = clamp(dot(N_rip, V), 0.0, 1.0);
  float fresnel = 0.028 + 0.972 * pow(1.0 - ndotv, 4.1);

  float height_grad = clamp((v_wave_height + 0.55) / max(u_base_height * 1.08, 2.6), 0.0, 1.0);
  vec3 water_body = mix(u_deep_color, u_mid_color, smoothstep(0.06, 0.74, height_grad));

  // Moonlit silver-teal crest translucency
  float back_scatter = pow(clamp(dot(V, -L + N_rip * 0.50), 0.0, 1.0), 2.5);
  float thin_crest = smoothstep(0.26, 0.94, height_grad) * (0.45 + 0.55 * v_face_energy);
  float sss = clamp(thin_crest * (0.55 + 0.65 * back_scatter), 0.0, 1.0);
  water_body = mix(water_body, u_moon_teal, sss * 0.72);

  float fluid_tone = (n1.z + n2.z) * 0.5;
  vec3 water_col = water_body * (0.72 + 0.36 * ndotl + (fluid_tone - 0.85) * 0.24);

  // Two-Tone Silver-Twilight-to-Midnight-Indigo Fresnel Reflection
  vec3 R = reflect(-V, N_rip);
  float refl_elev = clamp(R.y, 0.0, 1.0);
  vec3 sky_refl = mix(u_sky_reflect_color, u_sky_zenith_color, pow(refl_elev, 0.48));
  vec3 col = mix(water_col, sky_refl, clamp(fresnel * 0.94, 0.0, 0.92));

  // Shimmering silver moonlight glitter path across dark mirror glass!
  float spec_broad = pow(clamp(dot(N_rip, H), 0.0, 1.0), 28.0);
  float spec_sparkle = pow(clamp(dot(N_rip, H), 0.0, 1.0), 240.0);
  col += u_sun_color * (spec_broad * 0.42 + spec_sparkle * 1.95 * (0.45 + 0.55 * detail_fade));

  // --- Moonlit Silver Whitewater with Subtle Bioluminescent Pale-Cyan Rim ---
  float foam_pat = clamp((n1.x * 0.34 + n2.y * 0.34 + n3.x * 0.32) * 0.55 + 0.52, 0.0, 1.0);
  float foam_val = v_foam + (foam_pat - 0.48) * 0.46;

  float biolum = smoothstep(0.16, 0.48, foam_val);
  col = mix(col, vec3(0.32, 0.72, 0.84), biolum * 0.46);

  float foam_core = smoothstep(0.42, 0.62, foam_val);
  float foam_lace = smoothstep(0.62, 0.80, foam_pat) * smoothstep(0.12, 0.42, v_foam) * 0.78;
  float total_foam = clamp(max(foam_core, foam_lace), 0.0, 1.0);
  vec3 foam_lit = mix(vec3(0.46, 0.58, 0.72), vec3(0.84, 0.91, 0.98), 0.42 + 0.58 * ndotl);
  col = mix(col, foam_lit, total_foam);

  float haze = smoothstep(135.0, 278.0, dist);
  col = mix(col, u_haze_color, haze * 0.88);

  gl_FragColor = vec4(clamp(col, 0.015, 1.0), 1.0);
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
      u_break_dir: { value: 1.0 },
      u_base_height: { value: 2.60 },
      u_steepness: { value: 1.04 },
      u_wave_speed: { value: 5.60 },
      u_set_period: { value: 72.0 },
      u_wave_spacing: { value: 14.8 },
      u_z_spawn: { value: -92.0 },
      u_z_fade_out: { value: 280.0 },
      u_reef_origin: { value: new THREE.Vector2(24.0, -16.0) },
      u_reef_slope: { value: 0.68 },
      u_swell_amps: { value: new THREE.Vector3(0.18, 0.10, 0.045) },
      u_normal_map: { value: normalTex },
      // Silver moonrise angled ahead-left over the dark mirror-glass bay
      u_sun_dir: { value: new THREE.Vector3(-0.44, 0.24, 0.865).normalize() },
      u_sun_color: { value: new THREE.Color(0xe6f0ff) },
      u_deep_color: { value: new THREE.Color(0x050e1c) },
      u_mid_color: { value: new THREE.Color(0x0d2642) },
      u_moon_teal: { value: new THREE.Color(0x26687e) },
      u_sky_reflect_color: { value: new THREE.Color(0x6e8aa8) },
      u_sky_zenith_color: { value: new THREE.Color(0x0c1b33) },
      u_haze_color: { value: new THREE.Color(0x3a4e66) },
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
    this._sprayCount = 140;
    const geo = new THREE.IcosahedronGeometry(0.13, 0);
    const mat = new THREE.MeshBasicMaterial({
      color: 0xcce8f8,
      transparent: true,
      opacity: 0.36,
      depthWrite: false,
    });
    this._sprayMesh = new THREE.InstancedMesh(geo, mat, this._sprayCount);
    this._sprayMesh.frustumCulled = false;
    this._sprayData = [];
    for (let i = 0; i < this._sprayCount; i++) {
      this._sprayData.push({ pos: new THREE.Vector3(0, -50, 0), vel: new THREE.Vector3(), life: Math.random() });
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
      s.life += delta * 1.05;
      if (s.life >= 1.0 && peelPts.length > 0) {
        const pt = peelPts[i % peelPts.length];
        s.pos.set(
          pt.x + (Math.random() - 0.5) * 5.6,
          pt.y + 0.14 + Math.random() * 0.42,
          pt.z + (Math.random() - 0.5) * 1.2
        );
        s.vel.set((Math.random() - 0.5) * 1.7, 1.6 + Math.random() * 1.9, -2.4 - Math.random() * 1.8);
        s.life = 0.0;
      } else {
        s.vel.y -= 4.6 * delta;
        s.pos.addScaledVector(s.vel, delta);
      }

      const scale = peelPts.length > 0 ? Math.sin(Math.min(s.life, 1.0) * Math.PI) * 1.26 : 0.001;
      this._dummy.position.copy(s.pos);
      this._dummy.scale.setScalar(Math.max(scale, 0.001));
      this._dummy.updateMatrix();
      this._sprayMesh.setMatrixAt(i, this._dummy.matrix);
    }
    this._sprayMesh.instanceMatrix.needsUpdate = true;
  }
}
