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
  float size_stretch = clamp(u_base_height / 2.4, 0.78, 1.75);

  float ph1 = world_z * 0.086 + bx * 0.018 - t * 0.74;
  float ph2 = world_z * 0.155 - bx * 0.068 - t * 1.08;
  float ph3 = world_z * 0.245 + bx * 0.115 + t * 1.36;
  float h =
    sin(ph1) * u_swell_amps.x +
    sin(ph2) * u_swell_amps.y +
    sin(ph3) * u_swell_amps.z;

  float dz_total = 0.0;
  float foam = 0.0;
  float face_energy = 0.0;

  for (int i = 0; i < 4; i++) {
    float fi = float(i);
    float age = mod(t - fi * u_wave_spacing, u_set_period);
    float z_crest = u_z_spawn + age * u_wave_speed;

    float dz_sb = z_crest - u_reef_origin.y;
    float gutter_dip = exp(-sqr((dz_sb - 92.0) / 30.0));
    float inner_reform = smoothstep(115.0, 155.0, dz_sb);
    float bx_peel = (u_reef_origin.x - 5.0) - dz_sb / u_reef_slope + 6.0 * gutter_dip - 9.0 * inner_reform;

    float crest_wobble = sin(bx * 0.046 - t * 0.34 + fi * 1.8) * 0.58;
    float wrap_offset = clamp((bx - (bx_peel - 5.0)) * 0.042, -4.6, 4.6) + crest_wobble;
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

    float shoal = smoothstep(-34.0, 12.0, dz_sb);
    float p = bx - bx_peel;
    float crest_spill = smoothstep(-2.6, 7.8, p) * shoal;
    float pocket = exp(-sqr((p + 4.4) / (15.0 * size_stretch))) * shoal;
    float shoulder_env = smoothstep(-132.0, -16.0, p);

    float reform_morph = 1.0 - 0.15 * gutter_dip + 0.16 * inner_reform;
    float section_pulse = (1.0 + 0.06 * sin(bx * 0.082 - t * 0.50 + fi * 2.1) * shoal) * reform_morph;
    float line_amp = mix(0.55, 1.0, shoulder_env) * section_pulse;
    line_amp += 0.18 * pocket;
    line_amp = mix(line_amp, 0.80, crest_spill * 0.60);
    float wave_amp = u_base_height * mix(0.50, 1.0, shoal) * line_amp * life_env;

    float width_scale = 1.0 + 0.24 * gutter_dip - 0.12 * inner_reform;
    float w_front = (mix(9.8, 6.5, shoal) * size_stretch * width_scale) / steep;
    w_front = mix(w_front, (5.9 * size_stretch * width_scale) / steep, pocket * 0.52);
    float w_back = 14.8 * size_stretch;
    float width = mix(w_back, w_front, smoothstep(-3.2, 3.2, u));

    float crest_bell = exp(-sqr(u / width));
    float trough_depth = 0.20 * clamp(steep, 0.94, 1.35) * (1.0 - 0.15 * gutter_dip + 0.12 * inner_reform);
    float trough = -trough_depth * shoal * exp(-sqr((u - 1.46 * w_front) / (0.94 * w_front)));
    float peak_lift = (0.11 * steep) * pocket * exp(-sqr((u - 0.24 * size_stretch) / (2.1 * size_stretch / steep)));
    float face_rib = sin(bx * 0.19 - u * 0.30 + t * 1.15) * 0.032 * crest_bell * shoal;

    h += wave_amp * (crest_bell + trough + peak_lift) + face_rib;
    dz_total += crest_bell * shoal * life_env * 0.40 * clamp(wave_amp / 2.4, 0.5, 1.6);

    float foam_width = (1.38 * size_stretch) / sqrt(steep);
    float top_band = exp(-sqr((u - 0.38 * size_stretch / steep) / foam_width));
    float spill_foam = smoothstep(-5.0, 2.0, p) * (1.0 - smoothstep(14.0, 36.0, p)) * top_band * shoal * 0.84;
    float trail_lace = crest_spill * exp(-sqr((u - 1.08 * size_stretch / steep) / (foam_width * 1.26))) * 0.42;
    foam = max(foam, max(spill_foam, trail_lace) * life_env);

    float on_front_face = smoothstep(-1.1, 1.7, u) * (1.0 - smoothstep(w_front * 1.14, w_front * 1.92, u));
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

// Slipstream — Luminous Pale-Rose Dawn Glassy Sandbank Water Shader:
// - Silky low-bump mirror surface revealing golden-pink dawn sandbars & deeper mid-bay gutter
// - Two-Tone Rose-Apricot-to-Lavender-Aqua Fresnel Reflections + warm first-light glitter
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

  // Silky dawn-glass normal tiles (frictionless skim sheen!)
  vec2 p = v_world_pos.xz;
  vec2 uv1 = p * 0.036 + vec2(u_time * 0.010, -u_time * 0.025);
  vec2 uv2 = rot2(p, 0.7986, 0.6018) * 0.074 + vec2(-u_time * 0.015, -u_time * 0.033);
  vec2 uv3 = rot2(p, 0.8746, -0.4848) * 0.160 + vec2(u_time * 0.018, -u_time * 0.052);

  vec3 n1 = texture2D(u_normal_map, uv1).xyz * 2.0 - 1.0;
  vec3 n2 = texture2D(u_normal_map, uv2).xyz * 2.0 - 1.0;
  vec3 n3 = texture2D(u_normal_map, uv3).xyz * 2.0 - 1.0;

  vec2 bump_xz = (n1.xy * 0.34 + n2.xy * 0.26 + n3.xy * 0.16 * detail_fade) * (0.28 + 0.24 * detail_fade);
  vec3 N_rip = normalize(N + vec3(bump_xz.x, 0.0, bump_xz.y));

  float ndotl = clamp(dot(N_rip, L), 0.0, 1.0);
  float ndotv = clamp(dot(N_rip, V), 0.0, 1.0);
  float fresnel = 0.024 + 0.976 * pow(1.0 - ndotv, 4.3);

  // --- Two-Stage Sandbar Floor: Outer Sandbar -> Deeper Gutter -> Shallow Inner Sandbank ---
  float bx = v_world_pos.x * u_break_dir;
  float dz_bed = v_world_pos.z - u_reef_origin.y;
  float gutter_dip = exp(-sqr((dz_bed - 92.0) / 30.0));
  float inner_ref = smoothstep(115.0, 155.0, dz_bed);
  float bx_shelf = (u_reef_origin.x - 5.0) - dz_bed / u_reef_slope + 6.0 * gutter_dip - 9.0 * inner_ref;
  float shelf_mask = smoothstep(-28.0, 11.0, bx - bx_shelf) * smoothstep(-30.0, 18.0, dz_bed);
  float base_depth = mix(11.5, 1.40, shelf_mask);
  float seabed_depth = clamp(base_depth + gutter_dip * 2.2 * shelf_mask - inner_ref * 0.25 * shelf_mask, 1.10, 12.0) + max(v_wave_height, 0.0) * 0.62;

  vec2 bed_p = p + N_rip.xz * min(seabed_depth * 0.34, 1.5);
  float ripple_s = texture2D(u_normal_map, rot2(bed_p, 0.92, 0.39) * 0.052).r;
  vec3 sand_col = mix(vec3(0.95, 0.85, 0.72), vec3(0.76, 0.68, 0.56), smoothstep(0.35, 0.72, ripple_s));

  float caustic_a = abs(n1.x - n2.y);
  float caustic_b = abs(n2.x + n3.y);
  float caustics = pow(clamp(1.0 - min(caustic_a, caustic_b) * 1.48, 0.0, 1.0), 3.6);
  sand_col += vec3(0.56, 0.46, 0.40) * caustics * (0.45 + 0.52 * detail_fade) * smoothstep(7.0, 1.2, seabed_depth);

  vec3 absorb = exp(-seabed_depth * vec3(0.44, 0.14, 0.12));
  float height_grad = clamp((v_wave_height + 0.50) / max(u_base_height * 1.08, 2.4), 0.0, 1.0);
  vec3 water_body = mix(u_deep_color, u_mid_color, smoothstep(0.05, 0.72, height_grad));
  water_body = mix(water_body, u_jade_color, shelf_mask * 0.42);

  float back_scatter = pow(clamp(dot(V, -L + N_rip * 0.48), 0.0, 1.0), 2.3);
  float thin_crest = smoothstep(0.22, 0.94, height_grad) * (0.45 + 0.55 * v_face_energy);
  float sss = clamp(thin_crest * (0.62 + 0.58 * back_scatter), 0.0, 1.0);
  water_body = mix(water_body, u_jade_color * 1.15, sss * 0.78);

  float clarity = clamp((1.0 - fresnel) * smoothstep(10.0, 1.15, seabed_depth) * (0.48 + 0.50 * detail_fade), 0.0, 0.86);
  vec3 water_col = mix(water_body, sand_col * absorb + water_body * (1.0 - absorb) * 0.54, clarity);

  float fluid_tone = (n1.z + n2.z) * 0.5;
  water_col *= (0.78 + 0.28 * ndotl + (fluid_tone - 0.85) * 0.22);

  // Two-Tone Pale-Rose Dawn to Lavender-Blue Sky Fresnel Reflection
  vec3 R = reflect(-V, N_rip);
  float refl_elev = clamp(R.y, 0.0, 1.0);
  vec3 sky_refl = mix(u_sky_reflect_color, u_sky_zenith_color, pow(refl_elev, 0.50));
  vec3 col = mix(water_col, sky_refl, clamp(fresnel * 0.92, 0.0, 0.90));

  // Warm rose-apricot first-light shimmer path
  float spec_broad = pow(clamp(dot(N_rip, H), 0.0, 1.0), 30.0);
  float spec_sparkle = pow(clamp(dot(N_rip, H), 0.0, 1.0), 260.0);
  col += u_sun_color * (spec_broad * 0.38 + spec_sparkle * 1.70 * (0.45 + 0.55 * detail_fade));

  float foam_pat = clamp((n1.x * 0.34 + n2.y * 0.34 + n3.x * 0.32) * 0.55 + 0.52, 0.0, 1.0);
  float foam_val = v_foam + (foam_pat - 0.48) * 0.46;
  float aerated = smoothstep(0.16, 0.46, foam_val);
  col = mix(col, vec3(0.68, 0.86, 0.84), aerated * 0.50);

  float foam_core = smoothstep(0.42, 0.62, foam_val);
  float foam_lace = smoothstep(0.62, 0.80, foam_pat) * smoothstep(0.12, 0.42, v_foam) * 0.78;
  float total_foam = clamp(max(foam_core, foam_lace), 0.0, 1.0);
  vec3 foam_lit = mix(vec3(0.90, 0.86, 0.86), vec3(1.00, 0.95, 0.92), 0.45 + 0.55 * ndotl);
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
      u_base_height: { value: 2.20 },
      u_steepness: { value: 1.08 },
      u_wave_speed: { value: 5.85 },
      u_set_period: { value: 64.0 },
      u_wave_spacing: { value: 13.2 },
      u_z_spawn: { value: -86.0 },
      u_z_fade_out: { value: 320.0 },
      u_reef_origin: { value: new THREE.Vector2(24.0, -14.0) },
      u_reef_slope: { value: 0.66 },
      u_swell_amps: { value: new THREE.Vector3(0.16, 0.09, 0.045) },
      u_normal_map: { value: normalTex },
      u_sun_dir: { value: new THREE.Vector3(-0.48, 0.16, 0.862).normalize() },
      u_sun_color: { value: new THREE.Color(0xffd8c2) },
      u_deep_color: { value: new THREE.Color(0x10314a) },
      u_mid_color: { value: new THREE.Color(0x1b6a75) },
      u_jade_color: { value: new THREE.Color(0x46b8a8) },
      u_sky_reflect_color: { value: new THREE.Color(0xf6c4b2) },
      u_sky_zenith_color: { value: new THREE.Color(0x567da6) },
      u_haze_color: { value: new THREE.Color(0xf0d6c8) },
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
      color: 0xfff2ea,
      transparent: true,
      opacity: 0.42,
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
          pt.x + (Math.random() - 0.5) * 5.2,
          pt.y + 0.14 + Math.random() * 0.42,
          pt.z + (Math.random() - 0.5) * 1.2
        );
        s.vel.set((Math.random() - 0.5) * 1.8, 1.7 + Math.random() * 2.0, -2.5 - Math.random() * 1.9);
        s.life = 0.0;
      } else {
        s.vel.y -= 4.8 * delta;
        s.pos.addScaledVector(s.vel, delta);
      }

      const scale = peelPts.length > 0 ? Math.sin(Math.min(s.life, 1.0) * Math.PI) * 1.28 : 0.001;
      this._dummy.position.copy(s.pos);
      this._dummy.scale.setScalar(Math.max(scale, 0.001));
      this._dummy.updateMatrix();
      this._sprayMesh.setMatrixAt(i, this._dummy.matrix);
    }
    this._sprayMesh.instanceMatrix.needsUpdate = true;
  }
}
