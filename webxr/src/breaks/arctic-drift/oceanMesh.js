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
  float size_stretch = clamp(u_base_height / 2.6, 0.78, 1.78);

  float ph1 = world_z * 0.092 + bx * 0.024 - t * 0.80;
  float ph2 = world_z * 0.165 - bx * 0.072 - t * 1.16;
  float ph3 = world_z * 0.252 + bx * 0.118 + t * 1.44;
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

    float dz_rc = z_crest - u_reef_origin.y;
    float wedge_peak = exp(-sqr((dz_rc - 24.0) / 30.0));
    float inner_bend = smoothstep(80.0, 175.0, dz_rc);
    float bx_peel = (u_reef_origin.x - 5.0) - dz_rc / u_reef_slope + 7.0 * wedge_peak - 10.0 * inner_bend;

    float crest_wobble = sin(bx * 0.050 - t * 0.38 + fi * 1.8) * 0.64;
    float wrap_offset = clamp((bx - (bx_peel - 5.0)) * 0.044, -4.8, 4.8) + crest_wobble;
    float local_z_crest = z_crest - wrap_offset;
    float u = world_z - local_z_crest;

    float u_scale = max(size_stretch, 1.0);
    if (u < -68.0 * u_scale || u > 58.0 * u_scale) { continue; }

    float entry_env = smoothstep(u_z_spawn + 6.0, u_z_spawn + 24.0, z_crest);
    float exit_env = 1.0 - smoothstep(u_z_fade_out - 14.0, u_z_fade_out, z_crest);
    float life_env = entry_env * exit_env;
    if (life_env <= 0.001) continue;

    float shoal = smoothstep(-34.0, 12.0, dz_rc);
    float p = bx - bx_peel;
    float crest_spill = smoothstep(-2.6, 7.8, p) * shoal;
    float pocket = exp(-sqr((p + 4.4) / (14.4 * size_stretch))) * shoal;
    float shoulder_env = smoothstep(-134.0, -16.0, p);

    float wedge_morph = 1.0 + 0.16 * wedge_peak + 0.08 * inner_bend;
    float section_pulse = (1.0 + 0.08 * sin(bx * 0.090 - t * 0.56 + fi * 2.1) * shoal) * wedge_morph;
    float line_amp = mix(0.54, 1.0, shoulder_env) * section_pulse;
    line_amp += 0.24 * pocket;
    line_amp = mix(line_amp, 0.80, crest_spill * 0.62);
    float wave_amp = u_base_height * mix(0.50, 1.0, shoal) * line_amp * life_env;

    float wedge_width_scale = 1.0 - 0.12 * wedge_peak - 0.06 * inner_bend;
    float w_front = (mix(9.0, 5.6, shoal) * size_stretch * wedge_width_scale) / steep;
    w_front = mix(w_front, (4.8 * size_stretch * wedge_width_scale) / steep, pocket * 0.64);
    float w_back = 14.5 * size_stretch;
    float width = mix(w_back, w_front, smoothstep(-3.0, 3.0, u));

    float uw = u / width;
    float crest_bell = exp(-(uw * uw));
    float trough_depth = (0.28 + 0.10 * pocket) * clamp(steep, 0.96, 1.32) * (1.0 + 0.10 * wedge_peak);
    float ut = (u - 1.36 * w_front) / (0.86 * w_front);
    float trough = -trough_depth * shoal * exp(-(ut * ut));
    float upk = (u - 0.18 * size_stretch) / (1.85 * size_stretch / steep);
    float peak_lift = (0.18 * steep) * pocket * exp(-(upk * upk));
    float face_rib = sin(bx * 0.22 - u * 0.34 + t * 1.30) * 0.045 * crest_bell * shoal;

    h += wave_amp * (crest_bell + trough + peak_lift) + face_rib;
    // Unified 3D Moving Reef Scoop horizontal displacement (head-safe clamp for <=4.0m fjord wedge)
    float scoop_amp = shoal * life_env * clamp(wave_amp / 2.6, 0.45, 1.36) * (0.28 + 0.72 * pocket);
    float ul = (u - 0.08 * size_stretch) / (1.55 * size_stretch / steep);
    float uf = (u - 0.60 * w_front) / (0.48 * w_front);
    float ud = (u - 1.30 * w_front) / (0.72 * w_front);
    dz_total += (exp(-(ul * ul)) * 2.08 - exp(-(uf * uf)) * 0.76 - exp(-(ud * ud)) * 0.34) * scoop_amp;

    float foam_width = (1.32 * size_stretch) / sqrt(steep);
    float ub = (u - 0.32 * size_stretch / steep) / foam_width;
    float top_band = exp(-(ub * ub));
    float spill_foam = smoothstep(-5.0, 2.0, p) * (1.0 - smoothstep(14.0, 36.0, p)) * top_band * shoal * 0.86;
    float ulace = (u - 1.05 * size_stretch / steep) / (foam_width * 1.24);
    float trail_lace = crest_spill * exp(-(ulace * ulace)) * 0.44;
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

// Arctic Drift — Blue-Hour Lofoten Winter Fjord Glassy Water Shader:
// - Deep North Atlantic dark-emerald & steel-slate troughs shifting to luminous ice-teal wave walls
// - Beer-Lambert submerged dark granite cobbles visible over the shallow fjord wedge
// - Two-Tone Frosty Blue-Hour Fresnel Reflections + subtle pale emerald aurora shimmer on the glass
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

  // 3 rotated seamless ocean normal-map tiles groomed by crisp Arctic fjord katabatic air
  vec2 p = v_world_pos.xz;
  vec2 uv1 = p * 0.039 + vec2(u_time * 0.012, -u_time * 0.029);
  vec2 uv2 = rot2(p, 0.7986, 0.6018) * 0.082 + vec2(-u_time * 0.016, -u_time * 0.038);
  vec2 uv3 = rot2(p * vec2(1.32, 0.86), 0.8746, -0.4848) * 0.172 + vec2(u_time * 0.020, u_time * 0.085);

  vec3 n1 = texture2D(u_normal_map, uv1).xyz * 2.0 - 1.0;
  vec3 n2 = texture2D(u_normal_map, uv2).xyz * 2.0 - 1.0;
  vec3 n3 = texture2D(u_normal_map, uv3).xyz * 2.0 - 1.0;

  vec2 bump_xz = (n1.xy * 0.36 + n2.xy * 0.28 + n3.xy * 0.20 * detail_fade) * (0.34 + 0.26 * detail_fade);
  vec3 N_rip = normalize(N + vec3(bump_xz.x, 0.0, bump_xz.y));

  float ndotl = clamp(dot(N_rip, L), 0.0, 1.0);
  float ndotv = clamp(dot(N_rip, V), 0.0, 1.0);
  float fresnel = 0.028 + 0.972 * pow(1.0 - ndotv, 4.3);

  // --- Lofoten Fjord Granite-Cobble Wedge Seabed ---
  float bx = v_world_pos.x * u_break_dir;
  float dz_bed = v_world_pos.z - u_reef_origin.y;
  float wedge_peak = exp(-sqr((dz_bed - 24.0) / 30.0));
  float inner_bend = smoothstep(80.0, 180.0, dz_bed);
  float bx_shelf = (u_reef_origin.x - 5.0) - dz_bed / u_reef_slope + 7.0 * wedge_peak - 10.0 * inner_bend;
  float shelf_mask = smoothstep(-24.0, 10.0, bx - bx_shelf) * smoothstep(-28.0, 16.0, dz_bed);
  float base_depth = mix(15.5, 1.55, shelf_mask);
  float seabed_depth = clamp(base_depth - wedge_peak * 0.25 * shelf_mask, 1.25, 16.0) + max(v_wave_height, 0.0) * 0.58;

  vec2 bed_p = p + N_rip.xz * min(seabed_depth * 0.32, 1.4);
  float cobble_a = texture2D(u_normal_map, rot2(bed_p, 0.88, 0.47) * 0.062).r;
  float cobble_b = texture2D(u_normal_map, rot2(bed_p, 0.56, -0.83) * 0.155).g;
  vec3 seabed_col = mix(vec3(0.24, 0.28, 0.30), vec3(0.11, 0.14, 0.16), smoothstep(0.34, 0.72, cobble_a * 0.6 + cobble_b * 0.4));

  // Subtle icy-cyan twilight caustics over shallow granite cobbles
  float caustic_a = abs(n1.x - n2.y);
  float caustic_b = abs(n2.x + n3.y);
  float caustics = pow(clamp(1.0 - min(caustic_a, caustic_b) * 1.52, 0.0, 1.0), 4.0);
  seabed_col += vec3(0.22, 0.42, 0.44) * caustics * (0.36 + 0.42 * detail_fade) * smoothstep(5.8, 1.3, seabed_depth);

  // Cold Arctic Beer-Lambert attenuation (clear icy emerald over dark granite)
  vec3 absorb = exp(-seabed_depth * vec3(0.54, 0.22, 0.19));
  float height_grad = clamp((v_wave_height + 0.55) / max(u_base_height * 1.08, 2.6), 0.0, 1.0);
  vec3 water_body = mix(u_deep_color, u_mid_color, smoothstep(0.06, 0.74, height_grad));
  water_body = mix(water_body, u_kelp_emerald, shelf_mask * 0.32);

  // Cold translucent jade-emerald crest glow
  float back_scatter = pow(clamp(dot(V, -L + N_rip * 0.48), 0.0, 1.0), 2.4);
  float thin_crest = smoothstep(0.24, 0.94, height_grad) * (0.45 + 0.55 * v_face_energy);
  float sss = clamp(thin_crest * (0.52 + 0.58 * back_scatter), 0.0, 1.0);
  vec3 sss_col = mix(u_kelp_emerald * 1.15, vec3(0.32, 0.76, 0.66), back_scatter * 0.52);
  water_body = mix(water_body, sss_col, sss * 0.74);

  float clarity = clamp((1.0 - fresnel) * smoothstep(8.5, 1.3, seabed_depth) * (0.40 + 0.46 * detail_fade), 0.0, 0.72);
  vec3 water_col = mix(water_body, seabed_col * absorb + water_body * (1.0 - absorb) * 0.58, clarity);

  float fluid_tone = (n1.z + n2.z) * 0.5;
  water_col *= (0.74 + 0.32 * ndotl + (fluid_tone - 0.85) * 0.24);

  // Two-Tone Frosty Blue-Hour Fresnel Reflection + Subtle Aurora-Emerald Sheen
  vec3 R = reflect(-V, N_rip);
  float refl_elev = clamp(R.y, 0.0, 1.0);
  vec3 sky_refl = mix(u_sky_reflect_color, u_sky_zenith_color, pow(refl_elev, 0.52));
  float aurora_band = smoothstep(0.10, 0.45, R.x) * smoothstep(0.08, 0.42, R.y) * (1.0 - smoothstep(0.45, 0.78, R.y));
  sky_refl += vec3(0.16, 0.48, 0.36) * aurora_band * 0.28;
  vec3 col = mix(water_col, sky_refl, clamp(fresnel * 0.92, 0.0, 0.90));

  // Crisp pale-ice & faint aurora specular shimmer on the Arctic glass
  float spec_broad = pow(clamp(dot(N_rip, H), 0.0, 1.0), 30.0);
  float spec_sparkle = pow(clamp(dot(N_rip, H), 0.0, 1.0), 210.0);
  col += u_sun_color * (spec_broad * 0.34 + spec_sparkle * 1.45 * (0.45 + 0.55 * detail_fade));

  // --- Cold Snow-White Arctic Whitewater & Crisp Lip Lace ---
  float foam_pat = clamp(
    (n1.x * 0.34 + n2.y * 0.34 + n3.x * 0.32) * 0.55 + 0.52,
    0.0,
    1.0
  );
  float foam_val = v_foam + (foam_pat - 0.48) * 0.46;

  float aerated = smoothstep(0.16, 0.46, foam_val);
  col = mix(col, vec3(0.44, 0.72, 0.74), aerated * 0.52);

  float foam_core = smoothstep(0.42, 0.62, foam_val);
  float foam_lace = smoothstep(0.62, 0.80, foam_pat) * smoothstep(0.12, 0.42, v_foam) * 0.78;
  float total_foam = clamp(max(foam_core, foam_lace), 0.0, 1.0);
  vec3 foam_lit = mix(vec3(0.76, 0.84, 0.88), vec3(0.94, 0.98, 1.00), 0.45 + 0.55 * ndotl);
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
      u_base_height: { value: 2.60 },
      u_steepness: { value: 1.14 },
      u_wave_speed: { value: 5.90 },
      u_set_period: { value: 15.0 },
      u_wave_spacing: { value: 88.5 },
      u_z_spawn: { value: -76.0 },
      u_z_fade_out: { value: 300.0 },
      u_reef_origin: { value: new THREE.Vector2(18.0, -18.0) },
      u_reef_slope: { value: 0.76 },
      u_swell_amps: { value: new THREE.Vector3(0.14, 0.08, 0.055) },
      u_normal_map: { value: normalTex },
      // Blue-hour Lofoten winter twilight + pale aurora-ice highlight
      u_sun_dir: { value: new THREE.Vector3(-0.48, 0.22, 0.848).normalize() },
      u_sun_color: { value: new THREE.Color(0xc8ece4) },
      u_deep_color: { value: new THREE.Color(0x051822) },
      u_mid_color: { value: new THREE.Color(0x0d3d4a) },
      u_kelp_emerald: { value: new THREE.Color(0x1f6e6e) },
      u_sky_reflect_color: { value: new THREE.Color(0x6c8294) },
      u_sky_zenith_color: { value: new THREE.Color(0x183044) },
      u_haze_color: { value: new THREE.Color(0x566c7e) },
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
    this._sprayCount = 160;
    const geo = new THREE.IcosahedronGeometry(0.135, 0);
    const mat = new THREE.MeshBasicMaterial({
      color: 0xfff3de,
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
      s.life += delta * 1.05;
      if (s.life >= 1.0 && peelPts.length > 0) {
        const pt = peelPts[i % peelPts.length];
        s.pos.set(
          pt.x + (Math.random() - 0.5) * 5.6,
          pt.y + 0.16 + Math.random() * 0.46,
          pt.z + (Math.random() - 0.5) * 1.2
        );
        // Offshore Santa Ana feathering spray blowing gracefully back over the lip!
        s.vel.set((Math.random() - 0.5) * 2.0, 1.9 + Math.random() * 2.2, -3.1 - Math.random() * 2.4);
        s.life = 0.0;
      } else {
        s.vel.y -= 4.7 * delta;
        s.pos.addScaledVector(s.vel, delta);
      }

      const scale = peelPts.length > 0 ? Math.sin(Math.min(s.life, 1.0) * Math.PI) * 1.36 : 0.001;
      this._dummy.position.copy(s.pos);
      this._dummy.scale.setScalar(Math.max(scale, 0.001));
      this._dummy.updateMatrix();
      this._sprayMesh.setMatrixAt(i, this._dummy.matrix);
    }
    this._sprayMesh.instanceMatrix.needsUpdate = true;
  }
}
