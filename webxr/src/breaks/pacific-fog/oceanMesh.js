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
uniform vec2 u_swell_amps;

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
  float size_stretch = clamp(u_base_height / 3.2, 0.82, 2.35);

  float ph1 = world_z * 0.095 + bx * 0.022 - t * 0.88;
  float ph2 = world_z * 0.175 - bx * 0.078 - t * 1.28;
  float h = sin(ph1) * u_swell_amps.x + sin(ph2) * u_swell_amps.y;

  float dz_total = 0.0;
  float foam = 0.0;
  float face_energy = 0.0;

  for (int i = 0; i < 5; i++) {
    float age = mod(t - float(i) * u_wave_spacing, u_set_period);
    float z_crest = u_z_spawn + age * u_wave_speed;

    float wrap_offset = clamp((bx - (u_reef_origin.x - 12.0)) * 0.038, -4.0, 4.0);
    float local_z_crest = z_crest - wrap_offset;
    float u = world_z - local_z_crest;

    float u_scale = max(size_stretch, 1.0);
    if (u < -72.0 * u_scale || u > 62.0 * u_scale) { continue; }

    float entry_env = smoothstep(u_z_spawn + 6.0, u_z_spawn + 28.0, z_crest);
    float exit_env = 1.0 - smoothstep(u_z_fade_out - 14.0, u_z_fade_out, z_crest);
    float life_env = entry_env * exit_env;
    if (life_env <= 0.001) {
      continue;
    }

    float bx_peel = (u_reef_origin.x - 6.0) - (z_crest - u_reef_origin.y) / u_reef_slope;
    float shoal = smoothstep(-40.0, 14.0, z_crest - u_reef_origin.y);

    float p = bx - bx_peel;
    float crest_spill = smoothstep(-3.5, 9.0, p) * shoal;
    float pocket = exp(-sqr((p + 5.0) / (16.5 * size_stretch))) * shoal;
    float shoulder_env = smoothstep(-135.0, -22.0, p);

    float line_amp = mix(0.56, 1.0, shoulder_env);
    line_amp += 0.14 * pocket;
    line_amp = mix(line_amp, 0.85, crest_spill * 0.62);
    float wave_amp = u_base_height * mix(0.56, 1.0, shoal) * line_amp * life_env;

    float w_front = (mix(10.4, 7.5, shoal) * size_stretch) / steep;
    w_front = mix(w_front, (7.0 * size_stretch) / steep, pocket * 0.50);
    float w_back = 16.0 * size_stretch;
    float width = mix(w_back, w_front, smoothstep(-3.8, 3.8, u));

    float crest_bell = exp(-sqr(u / width));
    float trough_depth = 0.18 * clamp(steep, 1.0, 1.45);
    float trough = -trough_depth * shoal * exp(-sqr((u - 1.50 * w_front) / (0.98 * w_front)));
    float peak_lift = (0.08 * steep) * pocket * exp(-sqr((u - 0.28 * size_stretch) / (2.5 * size_stretch / steep)));

    h += wave_amp * (crest_bell + trough + peak_lift);
    // Gentle rolling forward pitch capped cleanly so standing surfer head never clips the wave face
    dz_total += crest_bell * shoal * life_env * 0.42 * clamp(wave_amp / 3.2, 0.5, 1.85);

    float foam_width = (1.55 * size_stretch) / sqrt(steep);
    float top_third_band = exp(-sqr((u - 0.45 * size_stretch / steep) / foam_width));
    float spill_foam = smoothstep(-6.0, 2.5, p) * (1.0 - smoothstep(14.0, 40.0, p)) * top_third_band * shoal * 0.82;
    float trail_lace = crest_spill * exp(-sqr((u - 1.15 * size_stretch / steep) / (foam_width * 1.3))) * 0.44;
    foam = max(foam, max(spill_foam, trail_lace) * life_env);

    float on_front_face = smoothstep(-1.2, 2.0, u) * (1.0 - smoothstep(w_front * 1.15, w_front * 1.95, u));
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

  const float eps = 0.28;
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

// Realistic Fluid Pacific Ocean Water Shader:
// 3 rotated seamless tileable ocean normal-map layers (zero axis-aligned grid lines!),
// shimmering golden sun facets, Beer-Lambert emerald-jade SSS, Schlick Fresnel, & organic frothy foam.
const OCEAN_FRAGMENT_SHADER = /* glsl */ `
precision highp float;
float sqr(float x) { return x * x; }

uniform float u_time;
uniform float u_break_dir;
uniform float u_base_height;
uniform sampler2D u_normal_map;
uniform vec3 u_sun_dir;
uniform vec3 u_sun_color;
uniform vec3 u_deep_color;
uniform vec3 u_mid_color;
uniform vec3 u_jade_color;
uniform vec3 u_sky_reflect_color;
uniform vec3 u_sky_zenith_color;
uniform vec3 u_haze_color;
uniform vec2 u_reef_origin;
uniform float u_reef_slope;
uniform float u_z_fade_out;

varying vec3 v_world_pos;
varying vec3 v_world_normal;
varying float v_foam;
varying float v_face_energy;
varying float v_wave_height;

vec2 rot2(vec2 p, float c, float s) {
  return vec2(p.x * c - p.y * s, p.x * s + p.y * c);
}

float sample_seabed_depth(vec2 xz) {
  float bx = xz.x * u_break_dir;
  float barCenterX = u_reef_origin.x - 5.0 - (xz.y - u_reef_origin.y) / u_reef_slope;
  float dBar = (bx - barCenterX) / 18.0;
  float outerBar = exp(-(dBar * dBar)) *
    smoothstep(u_reef_origin.y - 24.0, u_reef_origin.y + 12.0, xz.y) *
    (1.0 - smoothstep(u_z_fade_out - 14.0, u_z_fade_out, xz.y));
  float sandRip = 0.25 * sin(xz.x * 0.08 + xz.y * 0.06);
  float offshoreDrop = smoothstep(-28.0, -72.0, xz.y);
  float baseDepth = mix(5.4, 15.5, offshoreDrop);
  return clamp(baseDepth - outerBar * 3.65 + sandRip, 1.55, 16.0);
}

void main() {
  vec3 N = gl_FrontFacing ? normalize(v_world_normal) : -normalize(v_world_normal);
  vec3 L = normalize(u_sun_dir);
  vec3 V = normalize(cameraPosition - v_world_pos);
  vec3 H = normalize(L + V);

  float dist = length(v_world_pos.xz - cameraPosition.xz);
  float detail_fade = 1.0 - smoothstep(55.0, 220.0, dist);

  // 3 rotated, non-axis-aligned seamless ocean normal-map tiles scrolling across the swells
  vec2 p = v_world_pos.xz;
  vec2 uv1 = p * 0.042 + vec2(u_time * 0.015, -u_time * 0.036);
  vec2 uv2 = rot2(p, 0.7986, 0.6018) * 0.088 + vec2(-u_time * 0.022, -u_time * 0.048);   // +37 deg
  vec2 uv3 = rot2(p, 0.8746, -0.4848) * 0.195 + vec2(u_time * 0.032, -u_time * 0.082);   // -29 deg

  vec3 n1 = texture2D(u_normal_map, uv1).xyz * 2.0 - 1.0;
  vec3 n2 = texture2D(u_normal_map, uv2).xyz * 2.0 - 1.0;
  vec3 n3 = texture2D(u_normal_map, uv3).xyz * 2.0 - 1.0;

  // Fluid blended tangent normal perturbation (silky liquid curves, zero grid artifacts!)
  vec2 bump_xz = (n1.xy * 0.44 + n2.xy * 0.36 + n3.xy * 0.24 * detail_fade) * (0.48 + 0.34 * detail_fade);
  vec3 N_rip = normalize(N + vec3(bump_xz.x, 0.0, bump_xz.y));

  float ndotl = clamp(dot(N_rip, L), 0.0, 1.0);
  float ndotv = clamp(dot(N_rip, V), 0.0, 1.0);
  // Physical Schlick Fresnel for ocean water
  float fresnel = 0.02 + 0.98 * pow(1.0 - ndotv, 4.6);

  // Deep Pacific water absorption & backlit Beer-Lambert emerald-jade subsurface scattering
  float height_grad = clamp((v_wave_height + 0.65) / max(u_base_height * 1.05, 3.2), 0.0, 1.0);
  vec3 water_col = mix(u_deep_color, u_mid_color, smoothstep(0.05, 0.72, height_grad));

  float back_scatter = pow(clamp(dot(V, -L + N_rip * 0.45), 0.0, 1.0), 2.5);
  float thin_crest = smoothstep(0.24, 0.96, height_grad) * (0.45 + 0.55 * v_face_energy);
  float sss = clamp(thin_crest * (0.62 + 0.55 * back_scatter), 0.0, 1.0);
  water_col = mix(water_col, u_jade_color, sss * 0.78);

  // Subtle organic fluid shading from normal-map wavelets
  float fluid_tone = (n1.z + n2.z) * 0.5;
  water_col *= (0.76 + 0.32 * ndotl + (fluid_tone - 0.85) * 0.28);

  // Beer-Lambert Ocean Beach outer sandbar & dark coastal granite seabed visibility
  float seabed_depth = sample_seabed_depth(p) + max(v_wave_height, 0.0);
  vec2 refr_p = p + N_rip.xz * min(seabed_depth * 0.35, 1.8);
  float sand_tex = 0.5 + 0.5 * sin(refr_p.x * 0.45 + sin(refr_p.y * 0.32)) * cos(refr_p.y * 0.38);
  vec3 sandbar_col = mix(vec3(0.24, 0.27, 0.23), vec3(0.42, 0.40, 0.32), sand_tex);
  float caustic = pow(clamp(0.5 + 0.5 * (n1.x * n2.y - n1.y * n2.x), 0.0, 1.0), 3.0) * (0.35 + 0.65 * ndotl);
  sandbar_col += vec3(0.16, 0.20, 0.16) * caustic * detail_fade;
  vec3 transmittance = exp(-seabed_depth * vec3(0.62, 0.34, 0.28));
  water_col = mix(water_col, sandbar_col, clamp(transmittance.g * 0.68, 0.0, 0.62) * (1.0 - fresnel));

  // Two-Tone Sky-Gradient Fresnel Reflection (warm golden morning fog on steep faces -> cool slate-blue zenith on troughs)
  vec3 R = reflect(-V, N_rip);
  float refl_elev = clamp(R.y, 0.0, 1.0);
  vec3 sky_refl = mix(u_sky_reflect_color, u_sky_zenith_color, pow(refl_elev, 0.55));
  vec3 col = mix(water_col, sky_refl, clamp(fresnel * 0.90, 0.0, 0.88));

  // Glistening liquid-gold morning sun path shimmering smoothly across fluid wavelets!
  float spec_broad = pow(clamp(dot(N_rip, H), 0.0, 1.0), 26.0);
  float spec_sparkle = pow(clamp(dot(N_rip, H), 0.0, 1.0), 220.0);
  col += u_sun_color * (spec_broad * 0.30 + spec_sparkle * 1.38 * (0.45 + 0.55 * detail_fade));

  // --- Organic Frothy Pacific Whitewater & Lacy Foam Bubbles (driven by rotated fluid tiles!) ---
  float foam_pat = clamp(
    (n1.x * 0.35 + n2.y * 0.35 + n3.x * 0.30) * 0.55 + 0.52,
    0.0,
    1.0
  );
  float foam_val = v_foam + (foam_pat - 0.48) * 0.48;

  // Subsurface aerated turquoise-mint water beneath breaking whitewater
  float aerated = smoothstep(0.16, 0.46, foam_val);
  col = mix(col, vec3(0.56, 0.78, 0.77), aerated * 0.52);

  // Crisp frothy whitewater core + delicate wind-stretched sea-foam lace
  float foam_core = smoothstep(0.42, 0.62, foam_val);
  float foam_lace = smoothstep(0.62, 0.80, foam_pat) * smoothstep(0.12, 0.44, v_foam) * 0.78;
  float total_foam = clamp(max(foam_core, foam_lace), 0.0, 1.0);
  vec3 foam_lit = mix(vec3(0.86, 0.88, 0.86), vec3(0.99, 0.96, 0.91), 0.45 + 0.55 * ndotl);
  col = mix(col, foam_lit, total_foam);

  // Warm foggy Pacific horizon haze melting seamlessly into the 35mm SF panorama
  float haze = smoothstep(130.0, 275.0, dist);
  col = mix(col, u_haze_color, haze * 0.88);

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

    // Load seamless 512x512 multi-directional ocean normal map tile (guarded for headless Node tests)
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
      u_base_height: { value: 3.42 },
      u_steepness: { value: 1.0 },
      u_wave_speed: { value: 5.6 },
      u_set_period: { value: 64.0 },
      u_wave_spacing: { value: 12.8 },
      u_z_spawn: { value: -92.0 },
      u_z_fade_out: { value: 340.0 },
      u_reef_origin: { value: new THREE.Vector2(22.0, -14.0) },
      u_reef_slope: { value: 0.74 },
      u_swell_amps: { value: new THREE.Vector2(0.34, 0.18) },
      u_normal_map: { value: normalTex },
      u_sun_dir: { value: new THREE.Vector3(-0.08, 0.145, 0.986).normalize() },
      u_sun_color: { value: new THREE.Color(0xffdfa6) },
      u_deep_color: { value: new THREE.Color(0x0b293b) },
      u_mid_color: { value: new THREE.Color(0x18525e) },
      u_jade_color: { value: new THREE.Color(0x329188) },
      u_sky_reflect_color: { value: new THREE.Color(0xe6ccb0) },
      u_sky_zenith_color: { value: new THREE.Color(0x6d8aa1) },
      u_haze_color: { value: new THREE.Color(0xdecab0) },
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
    // Soft translucent sea-mist spray feathering off the peeling Pacific crest
    this._sprayCount = 120;
    const geo = new THREE.IcosahedronGeometry(0.14, 0);
    const mat = new THREE.MeshBasicMaterial({
      color: 0xf7f4ea,
      transparent: true,
      opacity: 0.48,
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
      s.life += delta * 1.15;
      if (s.life >= 1.0 && peelPts.length > 0) {
        const pt = peelPts[i % peelPts.length];
        s.pos.set(
          pt.x + (Math.random() - 0.5) * 5.8,
          pt.y + 0.20 + Math.random() * 0.55,
          pt.z + 0.5 + (Math.random() - 0.5) * 1.8
        );
        s.vel.set((Math.random() - 0.5) * 2.0, 1.4 + Math.random() * 2.2, -1.0 + Math.random() * 1.8);
        s.life = 0.0;
      } else {
        s.vel.y -= 6.0 * delta;
        s.pos.addScaledVector(s.vel, delta);
      }

      const scale = peelPts.length > 0 ? Math.sin(Math.min(s.life, 1.0) * Math.PI) * 1.25 : 0.001;
      this._dummy.position.copy(s.pos);
      this._dummy.scale.setScalar(Math.max(scale, 0.001));
      this._dummy.updateMatrix();
      this._sprayMesh.setMatrixAt(i, this._dummy.matrix);
    }
    this._sprayMesh.instanceMatrix.needsUpdate = true;
  }
}
