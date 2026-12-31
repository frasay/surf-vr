import * as THREE from 'three';

/**
 * Shared builder for 1- or 2-panel self-contained eye-level 35mm horizon capes.
 *
 * Each panel is mounted on an infinity-locked near-1:1 cylinder (r = 435m, H = 310m)
 * with pure-sky outer edge feathering (zero land touching margins) and optional RGB
 * exposure harmonization so two complementary panels blend invisibly into the same
 * 360-degree linear-matched sky dome while keeping 190°+ open ocean behind the sets.
 */
export function buildHorizonPanels({
  horizonGroup,
  texCache,
  panels,
  radius = 435,
  height = 310,
}) {
  const loader = typeof document !== 'undefined' ? new THREE.TextureLoader() : null;

  for (const p of panels) {
    let tex = texCache[p.url] || null;
    if (!tex && loader) {
      tex = loader.load(p.url);
      tex.colorSpace = THREE.SRGBColorSpace;
      tex.wrapS = THREE.ClampToEdgeWrapping;
      tex.wrapT = THREE.ClampToEdgeWrapping;
      tex.minFilter = THREE.LinearMipmapLinearFilter;
      tex.magFilter = THREE.LinearFilter;
      tex.generateMipmaps = true;
      tex.anisotropy = 8;
      texCache[p.url] = tex;
    }

    const thetaLength = p.thetaLength ?? Math.PI * 0.45;
    const thetaStart = p.thetaStart ?? -Math.PI * 0.46;
    const farGeo = new THREE.CylinderGeometry(radius, radius, height, 72, 1, true, thetaStart, thetaLength);

    const wl = p.waterlineUv ?? 0.5;
    const yOff = p.yOffset !== undefined ? p.yOffset : (0.5 - wl) * height;
    const edgeX = p.edgeX ?? 0.10;
    const edgeBot0 = p.edgeBot ? p.edgeBot[0] : wl - 0.008;
    const edgeBot1 = p.edgeBot ? p.edgeBot[1] : wl + 0.010;
    const edgeTop0 = p.edgeTop ? p.edgeTop[0] : 0.74;
    const edgeTop1 = p.edgeTop ? p.edgeTop[1] : 0.92;
    const gain = p.gain ?? [1.0, 1.0, 1.0];

    const farMat = new THREE.ShaderMaterial({
      side: THREE.BackSide,
      transparent: true,
      depthWrite: false,
      uniforms: {
        u_map: { value: tex },
        u_haze_color: { value: new THREE.Color(p.hazeColor ?? 0xcbc2b9) },
        u_gain: { value: new THREE.Vector3(gain[0], gain[1], gain[2]) },
        u_haze_base: { value: p.hazeBase ?? 0.07 },
        u_mist_amp: { value: p.mistAmp ?? 0.08 },
        u_wl: { value: wl },
        u_edge_x: { value: edgeX },
        u_edge_bot: { value: new THREE.Vector2(edgeBot0, edgeBot1) },
        u_edge_top: { value: new THREE.Vector2(edgeTop0, edgeTop1) },
      },
      vertexShader: /* glsl */ `
        varying vec2 v_uv;
        void main() {
          v_uv = uv;
          gl_Position = projectionMatrix * modelViewMatrix * vec4(position, 1.0);
        }
      `,
      fragmentShader: /* glsl */ `
        precision highp float;
        uniform sampler2D u_map;
        uniform vec3 u_haze_color;
        uniform vec3 u_gain;
        uniform float u_haze_base;
        uniform float u_mist_amp;
        uniform float u_wl;
        uniform float u_edge_x;
        uniform vec2 u_edge_bot;
        uniform vec2 u_edge_top;
        varying vec2 v_uv;

        void main() {
          vec2 uv = vec2(1.0 - v_uv.x, v_uv.y);
          vec3 tex = texture2D(u_map, uv).rgb * u_gain;

          // Subtle coastal aerial haze keeping landforms crisp while harmonizing both panels
          float low_mist = (1.0 - smoothstep(u_wl, u_wl + 0.22, uv.y)) * u_mist_amp;
          vec3 col = mix(tex, u_haze_color, clamp(u_haze_base + low_mist, 0.0, 0.28));

          // Pure-sky edge feathering ONLY — zero land sits in outer margins!
          float edge_x = smoothstep(0.0, u_edge_x, v_uv.x) * (1.0 - smoothstep(1.0 - u_edge_x, 1.0, v_uv.x));
          float edge_bot = smoothstep(u_edge_bot.x, u_edge_bot.y, v_uv.y);
          float edge_top = 1.0 - smoothstep(u_edge_top.x, u_edge_top.y, v_uv.y);
          float alpha = edge_x * edge_bot * edge_top;

          if (alpha < 0.005) discard;
          gl_FragColor = vec4(col, alpha);
        }
      `,
    });

    const farMesh = new THREE.Mesh(farGeo, farMat);
    farMesh.position.set(0, yOff, 0);
    farMesh.frustumCulled = false;
    farMesh.renderOrder = -3;
    horizonGroup.add(farMesh);
  }
}

export const FORWARD_RIGHT_ARC = { thetaStart: -Math.PI * 0.46, thetaLength: Math.PI * 0.45 };
export const FORWARD_LEFT_ARC = { thetaStart: Math.PI * 0.01, thetaLength: Math.PI * 0.45 };
