import * as THREE from 'three';
import { BREAKS, getBreakById } from './breaks/registry.js';
import { GameSettings } from './gameSettings.js';
import { SupBoard } from './supBoard.js';
import { XRSupRig } from './xrRig.js';
import { BoardHud } from './boardHud.js';
import { CoastalAudio } from './coastalAudio.js';
import { FishJumper } from './fishJump.js';
import { CoastalLife } from './coastalLife.js';
import { initQuiverSelector } from './quiverUi.js';
import { inkSharedUniforms } from './inkMaterial.js';
import { initAnalytics, trackEvent } from './analytics.js';

initAnalytics();

const settings = new GameSettings();
const scene = new THREE.Scene();
scene.background = new THREE.Color(settings.getBreakSpec().sceneBg);

const camera = new THREE.PerspectiveCamera(76, window.innerWidth / window.innerHeight, 0.05, 620);

const renderer = new THREE.WebGLRenderer({ antialias: true, powerPreference: 'high-performance' });
renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.5));
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.toneMapping = THREE.NoToneMapping;
renderer.xr.enabled = true;
renderer.xr.setReferenceSpaceType('local-floor');
document.body.appendChild(renderer.domElement);

// Shared persistent player entities (board, HUD, XR rig, audio, lineup fish & coastal life)
const supBoard = new SupBoard(null, null, settings);
const boardHud = new BoardHud(supBoard, settings);
const xrRig = new XRSupRig(renderer, camera, supBoard, boardHud, settings);
const coastalAudio = new CoastalAudio(settings.getBreakSpec().trackUrl);
const fishJumper = new FishJumper(settings);
const coastalLife = new CoastalLife(settings);

scene.add(supBoard.group);
scene.add(boardHud.group);
scene.add(xrRig.originGroup);
scene.add(fishJumper.group);
scene.add(coastalLife.group);

// Active lazy-loaded break world references
let waveField = null;
let oceanMesh = null;
let coastalEnv = null;
let breakLoadToken = 0;

function disposeObject3D(root) {
  if (!root) return;
  root.traverse((obj) => {
    if (obj.geometry && typeof obj.geometry.dispose === 'function') {
      obj.geometry.dispose();
    }
    if (obj.material) {
      const mats = Array.isArray(obj.material) ? obj.material : [obj.material];
      for (const m of mats) {
        if (!m) continue;
        for (const key of Object.keys(m)) {
          const val = m[key];
          if (val && val.isTexture && typeof val.dispose === 'function') {
            val.dispose();
          }
        }
        if (m.uniforms) {
          for (const u of Object.values(m.uniforms)) {
            if (u && u.value && u.value.isTexture && typeof u.value.dispose === 'function') {
              u.value.dispose();
            }
          }
        }
        if (typeof m.dispose === 'function') m.dispose();
      }
    }
  });
}

async function loadBreakWorld(breakId) {
  const token = ++breakLoadToken;
  const brk = getBreakById(breakId);
  applyVinylSleeveTheme(brk);
  syncUrlBreakParam(brk.id);
  coastalAudio.setTrack(brk.trackUrl);
  coastalAudio.setNightMode(brk.id === 'night-glass');

  const mod = await brk.load();
  if (token !== breakLoadToken) return; // superseded by a newer click

  // Cleanly remove & dispose previous break world
  if (coastalEnv && coastalEnv.group) {
    scene.remove(coastalEnv.group);
    disposeObject3D(coastalEnv.group);
  }
  if (oceanMesh && oceanMesh.group) {
    scene.remove(oceanMesh.group);
    disposeObject3D(oceanMesh.group);
  }

  scene.background = new THREE.Color(brk.sceneBg);
  waveField = new mod.WaveField(settings);
  oceanMesh = new mod.OceanMesh(waveField, settings);
  coastalEnv = new mod.CoastalEnvironment(waveField, settings);

  scene.add(coastalEnv.group);
  scene.add(oceanMesh.group);
  supBoard.setWorld(waveField, coastalEnv);

  boardHud.showToast(`${brk.name.toUpperCase()} · ${brk.region.toUpperCase()}`, 3.4);
  syncUIWithSettings();
}

function syncUrlBreakParam(breakId) {
  try {
    const url = new URL(window.location.href);
    url.searchParams.set('break', breakId);
    window.history.replaceState({}, '', url.toString());
  } catch (_) {
    // ignore history errors
  }
}

// Wire feedback hooks
supBoard.onWaveCaught = () => {
  const brk = settings.getBreakSpec();
  boardHud.showToast(brk.toastCaught, 2.4);
  xrRig.pulseBothHaptics(0.42, 90);
  coastalAudio.triggerSplash(0.75);
  trackEvent('wave_caught', {
    break_id: brk.id,
    wave_preset: settings.getWavePresetName(),
    board_id: settings.selectedBoardId,
    break_direction: settings.breakDirection > 0 ? 'right' : 'left',
    vr_active: settings.isVrActive,
  });
};
supBoard.onWipedOut = (reason = 'wave') => {
  const brk = settings.getBreakSpec();
  boardHud.showToast('WIPEOUT — PADDLING BACK OUT TO THE LINEUP...', 1.8);
  xrRig.pulseBothHaptics(0.72, 175);
  coastalAudio.triggerSplash(0.95);
  trackEvent('wipeout', {
    break_id: brk.id,
    reason,
    ride_time_s: Number(settings.currentRideTime.toFixed(1)),
    top_speed_kmh: Number((settings.topSpeedMps * 3.6).toFixed(1)),
  });
};
supBoard.onReset = () => {
  const brk = settings.getBreakSpec();
  boardHud.showToast(brk.toastReset, 2.2);
};
supBoard.onBuoyBounce = (impactSpeed = 4.0) => {
  const strength = Math.min(1.0, Math.max(0.75, impactSpeed / 6.0));
  xrRig.pulseBothHaptics(strength, 175);
  if (coastalAudio.triggerBuoyThud) coastalAudio.triggerBuoyThud(strength);
  else coastalAudio.triggerSplash(0.90);
  boardHud.showToast('THUD! BOUNCED OFF THE CHANNEL BUOY', 1.6);
};

// --- Landing Vinyl Crate Hub & WebXR Session Management ---
const overlay = document.getElementById('overlay');
const vrStatus = document.getElementById('vr-status');
const btnEnterVr = document.getElementById('btn-enter-vr');
const btnDesktop = document.getElementById('btn-desktop');
const floatingBar = document.getElementById('floating-bar');
const btnReenterVr = document.getElementById('btn-reenter-vr');
const btnBreak = document.getElementById('btn-break');
const btnWave = document.getElementById('btn-wave');
const btnSong = document.getElementById('btn-song');
const btnIntroSong = document.getElementById('btn-intro-song');
const btnSound = document.getElementById('btn-sound');
const btnIntroSound = document.getElementById('btn-intro-sound');
const btnLineup = document.getElementById('btn-lineup');
const btnMenu = document.getElementById('btn-menu');
const btnPrevBreak = document.getElementById('btn-prev-break');
const btnNextBreak = document.getElementById('btn-next-break');
const breakStrip = document.getElementById('break-strip');
const touchControls = document.getElementById('touch-controls');
const carvePad = document.getElementById('carve-pad');
const carveKnob = document.getElementById('carve-knob');
const isTouchDevice = 'ontouchstart' in window || navigator.maxTouchPoints > 0;

function applyVinylSleeveTheme(brk) {
  const root = document.documentElement.style;
  root.setProperty('--break-primary', brk.colors.primary);
  root.setProperty('--break-secondary', brk.colors.secondary);
  root.setProperty('--break-kelp', brk.colors.kelp);
  root.setProperty('--break-sun', brk.colors.sun);
  root.setProperty('--break-sky', brk.colors.sky);

  document.title = `${brk.name} — SURF VR | 12-Break WebXR Surfing Anthology`;

  const elTitle = document.getElementById('break-title');
  const elRegion = document.getElementById('break-region');
  const elTagline = document.getElementById('break-tagline');
  if (elTitle) elTitle.textContent = brk.name;
  if (elRegion) elRegion.textContent = brk.region;
  if (elTagline) elTagline.textContent = brk.tagline;

  const setFill = (id, col) => {
    const el = document.getElementById(id);
    if (el) el.setAttribute('fill', col);
  };
  setFill('svg-sky', brk.colors.sky);
  setFill('svg-sun', brk.colors.sun);
  setFill('svg-wave-1', brk.colors.secondary);
  setFill('svg-wave-2', brk.colors.primary);
  setFill('svg-wave-3', brk.colors.kelp);

  const stripesL = document.querySelectorAll('#stamp-stripes-l i');
  const stripesR = document.querySelectorAll('#stamp-stripes-r i');
  const colsL = [brk.colors.primary, brk.colors.sun, brk.colors.secondary];
  const colsR = [brk.colors.secondary, brk.colors.sun, brk.colors.primary];
  stripesL.forEach((el, i) => { el.style.background = colsL[i]; });
  stripesR.forEach((el, i) => { el.style.background = colsR[i]; });

  if (breakStrip) {
    breakStrip.querySelectorAll('.break-chip').forEach((chip) => {
      const active = chip.dataset.breakId === brk.id;
      chip.classList.toggle('is-active', active);
      chip.setAttribute('aria-selected', active ? 'true' : 'false');
    });
  }
}

function buildBreakStrip() {
  if (!breakStrip) return;
  breakStrip.innerHTML = '';
  for (const brk of BREAKS) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'break-chip';
    btn.role = 'tab';
    btn.dataset.breakId = brk.id;
    btn.textContent = brk.name;
    btn.addEventListener('click', () => {
      settings.setBreakById(brk.id, { syncBoard: true });
    });
    breakStrip.appendChild(btn);
  }
}

function syncUIWithSettings() {
  coastalAudio.setEnabled(settings.soundEnabled);
  coastalAudio.setSongEnabled(settings.songEnabled);
  const brk = settings.getBreakSpec();
  const soundText = settings.soundEnabled ? 'Sound: ON' : 'Sound: OFF';
  const hasTrack = Boolean(settings.getBreakSpec().trackUrl);
  const songText = !hasTrack ? 'Song: AMBIENT' : (settings.songEnabled ? 'Song: ON' : 'Song: OFF');
  if (btnSound) btnSound.textContent = soundText;
  if (btnIntroSound) {
    btnIntroSound.textContent = soundText;
    btnIntroSound.classList.toggle('is-off', !settings.soundEnabled);
  }
  if (btnSong) btnSong.textContent = songText;
  if (btnIntroSong) {
    btnIntroSong.textContent = songText;
    btnIntroSong.classList.toggle('is-off', !settings.songEnabled);
  }
  if (btnWave) btnWave.textContent = `Swell: ${settings.getWavePresetName()}`;
  if (btnBreak) btnBreak.textContent = `Break: ${brk.name}`;
  const boardSpec = settings.getBoardSpec();
  const sleeveBoard = document.getElementById('sleeve-board');
  const btnQuiver = document.getElementById('btn-quiver');
  if (sleeveBoard && boardSpec) sleeveBoard.textContent = `${boardSpec.shortName} ▾`;
  if (btnQuiver && boardSpec) btnQuiver.textContent = `Quiver: ${boardSpec.shortName}`;
}

buildBreakStrip();
settings.onChange(syncUIWithSettings);
settings.onBreakChange((brk) => {
  loadBreakWorld(brk.id);
  trackEvent('break_selected', { break_id: brk.id, break_name: brk.name });
});
syncUIWithSettings();

initQuiverSelector(settings, (spec) => {
  boardHud.showToast(`BOARD SWAPPED: ${spec.name.toUpperCase()}`, 2.4);
  trackEvent('board_selected', {
    break_id: settings.selectedBreakId,
    board_id: spec.id,
    board_name: spec.name,
  });
});

if (btnPrevBreak) btnPrevBreak.addEventListener('click', () => settings.cycleBreak(-1));
if (btnNextBreak) btnNextBreak.addEventListener('click', () => settings.cycleBreak(1));
if (btnBreak) btnBreak.addEventListener('click', () => settings.cycleBreak(1));
if (btnWave) btnWave.addEventListener('click', () => settings.cycleWavePreset());
if (btnSong) btnSong.addEventListener('click', () => settings.toggleSong());
if (btnIntroSong) btnIntroSong.addEventListener('click', () => settings.toggleSong());
if (btnSound) btnSound.addEventListener('click', () => settings.toggleSound());
if (btnIntroSound) btnIntroSound.addEventListener('click', () => settings.toggleSound());

// Wire HUD board button to open the Quiver selector popup
const btnQuiverHud = document.getElementById('btn-quiver-hud');
if (btnQuiverHud) {
  btnQuiverHud.addEventListener('click', () => {
    const qBtn = document.getElementById('btn-quiver');
    if (qBtn) qBtn.click();
  });
}

function updateCarveFromClientX(clientX) {
  if (!carvePad || !carveKnob) return;
  const rect = carvePad.getBoundingClientRect();
  const norm = Math.max(-1, Math.min(1, ((clientX - rect.left) / rect.width) * 2 - 1));
  xrRig.touchCarveInput = norm;
  carveKnob.style.left = `${50 + norm * 42}%`;
}

function resetTouchCarve() {
  xrRig.touchCarveInput = 0.0;
  if (carveKnob) carveKnob.style.left = '50%';
}

if (carvePad) {
  let activePointerId = null;
  carvePad.addEventListener('pointerdown', (e) => {
    e.stopPropagation();
    activePointerId = e.pointerId;
    carvePad.setPointerCapture(e.pointerId);
    updateCarveFromClientX(e.clientX);
  });
  carvePad.addEventListener('pointermove', (e) => {
    if (e.pointerId !== activePointerId) return;
    e.stopPropagation();
    updateCarveFromClientX(e.clientX);
  });
  const endDrag = (e) => {
    if (e.pointerId !== activePointerId) return;
    activePointerId = null;
    resetTouchCarve();
  };
  carvePad.addEventListener('pointerup', endDrag);
  carvePad.addEventListener('pointercancel', endDrag);
}

let vrSupported = false;

async function checkWebXR() {
  if (!('xr' in navigator)) {
    vrStatus.textContent = 'WebXR not detected — play right here on Tablet/Desktop, or open in a VR headset browser.';
    return;
  }
  try {
    vrSupported = await navigator.xr.isSessionSupported('immersive-vr');
    if (vrSupported) {
      vrStatus.textContent = 'VR headset ready — pick any break & board, then Enter VR!';
      btnEnterVr.disabled = false;
      btnReenterVr.style.display = 'inline-block';
    } else {
      vrStatus.textContent = 'No VR headset active — tap below to play on Tablet / Desktop, or open in VR.';
    }
  } catch (err) {
    vrStatus.textContent = `WebXR check note: ${err.message}`;
  }
}

async function startVRSession() {
  coastalAudio.start();
  try {
    const session = await navigator.xr.requestSession('immersive-vr', {
      optionalFeatures: ['local-floor', 'bounded-floor'],
    });
    await renderer.xr.setSession(session);
    overlay.classList.add('hidden');
    floatingBar.classList.remove('visible');
    if (touchControls) touchControls.classList.remove('visible');
    const brk = settings.getBreakSpec();
    boardHud.showToast(`${brk.name.toUpperCase()} · ${brk.region.toUpperCase()}`, 4.0);
    trackEvent('vr_session_start', {
      break_id: brk.id,
      board_id: settings.selectedBoardId,
      wave_preset: settings.getWavePresetName(),
    });
    session.addEventListener('end', () => {
      overlay.classList.remove('hidden');
      trackEvent('vr_session_end', {
        break_id: settings.selectedBreakId,
        waves_caught: settings.wavesCaught,
      });
    });
  } catch (err) {
    vrStatus.textContent = `Could not start VR session: ${err.message}`;
  }
}

btnEnterVr.addEventListener('click', startVRSession);
btnReenterVr.addEventListener('click', startVRSession);
btnDesktop.addEventListener('click', () => {
  coastalAudio.start();
  overlay.classList.add('hidden');
  floatingBar.classList.add('visible');
  if (isTouchDevice && touchControls) {
    touchControls.classList.add('visible');
  }
  trackEvent(isTouchDevice ? 'tablet_session_start' : 'desktop_preview_start', {
    break_id: settings.selectedBreakId,
    board_id: settings.selectedBoardId,
    wave_preset: settings.getWavePresetName(),
  });
});
btnLineup.addEventListener('click', () => supBoard.resetToLineup());
btnMenu.addEventListener('click', () => boardHud.toggleMenu());

window.addEventListener('resize', () => {
  camera.aspect = window.innerWidth / window.innerHeight;
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
});

// --- FormGate Contact / Feedback Modal (fg_site_9adf9339 + Cloudflare Turnstile) ---
const FORMGATE_ENDPOINT = 'https://formgate-worker.formgate-worker.workers.dev/submit';
const FORMGATE_SITE_KEY = 'fg_site_9adf9339';
const TURNSTILE_SITE_KEY = '0x4AAAAAAGXxYi45DsrmvA7Y';

const feedbackModal = document.getElementById('feedback-modal');
const btnOpenFeedback = document.getElementById('btn-open-feedback');
const btnCloseFeedback = document.getElementById('btn-close-feedback');
const feedbackForm = document.getElementById('feedback-form');
const fbTurnstileEl = document.getElementById('fb-turnstile');
const fbSubmitBtn = document.getElementById('fb-submit');
const fbStatusEl = document.getElementById('fb-status');

let turnstileWidgetId = null;

function ensureTurnstileRendered() {
  if (turnstileWidgetId !== null || !fbTurnstileEl) return;
  if (window.turnstile && typeof window.turnstile.render === 'function') {
    turnstileWidgetId = window.turnstile.render(fbTurnstileEl, {
      sitekey: TURNSTILE_SITE_KEY,
      theme: 'light',
    });
  } else {
    setTimeout(ensureTurnstileRendered, 250);
  }
}

function setFbStatus(type, msg) {
  if (!fbStatusEl) return;
  fbStatusEl.className = `fb-status visible ${type}`;
  fbStatusEl.textContent = msg;
}

if (btnOpenFeedback && feedbackModal) {
  btnOpenFeedback.addEventListener('click', () => {
    feedbackModal.classList.add('open');
    ensureTurnstileRendered();
  });
}
if (btnCloseFeedback && feedbackModal) {
  btnCloseFeedback.addEventListener('click', () => {
    feedbackModal.classList.remove('open');
  });
}
if (feedbackModal) {
  feedbackModal.addEventListener('click', (e) => {
    if (e.target === feedbackModal) feedbackModal.classList.remove('open');
  });
}
if (feedbackForm) {
  feedbackForm.addEventListener('submit', async (e) => {
    e.preventDefault();
    const formData = new FormData(feedbackForm);
    const name = String(formData.get('name') || '').trim();
    const email = String(formData.get('email') || '').trim();
    const headset = String(formData.get('headset') || '').trim();
    const message = String(formData.get('message') || '').trim();
    const website = String(formData.get('website') || '').trim();
    const token =
      (window.turnstile && turnstileWidgetId !== null && window.turnstile.getResponse(turnstileWidgetId)) ||
      String(formData.get('cf-turnstile-response') || '');

    if (!name || !email || !message) {
      setFbStatus('error', 'Please fill in your name, email, and message.');
      return;
    }
    if (!token) {
      setFbStatus('error', 'Please complete the quick verification check first.');
      return;
    }

    if (fbSubmitBtn) {
      fbSubmitBtn.disabled = true;
      fbSubmitBtn.textContent = 'Sending…';
    }
    setFbStatus('success', 'Sending your feedback…');

    const brk = settings.getBreakSpec();
    const boardSpec = settings.getBoardSpec();
    const subject = `SURF VR Feedback (${brk.name} · ${boardSpec ? boardSpec.shortName : 'Board'})`;

    try {
      const resp = await fetch(FORMGATE_ENDPOINT, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          site_key: FORMGATE_SITE_KEY,
          turnstile_token: token,
          subject,
          name,
          email,
          headset,
          message,
          website,
        }),
      });
      const result = await resp.json();
      if (resp.ok && result.ok) {
        setFbStatus('success', result.message || 'Thanks! Your feedback has been sent to Guy.');
        feedbackForm.reset();
        if (window.turnstile && turnstileWidgetId !== null) window.turnstile.reset(turnstileWidgetId);
        trackEvent('feedback_submitted', {
          break_id: brk.id,
          board_id: settings.selectedBoardId,
          headset,
        });
      } else {
        const fieldMsg = result.fields ? Object.values(result.fields).join(' ') : '';
        setFbStatus('error', fieldMsg || result.error || 'Could not send feedback. Please try again.');
        if (result.turnstile_reset && window.turnstile && turnstileWidgetId !== null) {
          window.turnstile.reset(turnstileWidgetId);
        }
      }
    } catch {
      setFbStatus('error', 'Could not reach the server. Please check your connection and try again.');
    } finally {
      if (fbSubmitBtn) {
        fbSubmitBtn.disabled = false;
        fbSubmitBtn.textContent = 'Send Feedback';
      }
    }
  });
}

checkWebXR();
loadBreakWorld(settings.selectedBreakId);

// --- Frame-Locked Uniform Sub-Stepping (eliminates 72Hz-vs-90Hz/120Hz VR horizon micro-shake!) ---
const MAX_SUBSTEP = 1.0 / 72.0;
let prevTimeMs = performance.now();

renderer.setAnimationLoop((nowMs) => {
  const frameDt = Math.min((nowMs - prevTimeMs) / 1000, 0.05);
  prevTimeMs = nowMs;

  if (frameDt > 0.0 && waveField && coastalEnv && oceanMesh) {
    // Advance physics by exact frameDt every display refresh (1 step at 72/90/120Hz, 2 even half-steps at 60Hz)
    const subSteps = Math.max(1, Math.min(4, Math.ceil(frameDt / MAX_SUBSTEP)));
    const subDt = frameDt / subSteps;
    for (let s = 0; s < subSteps; s++) {
      waveField.step(subDt);
      supBoard.step(subDt);
      xrRig.step(subDt);
    }

    inkSharedUniforms.u_time.value = waveField.simTime;
    inkSharedUniforms.u_base_height.value = waveField.baseWaveHeight * waveField.heightScale;
    coastalEnv.update(waveField.simTime, supBoard.position);
    oceanMesh.update(frameDt, supBoard.position);
    fishJumper.update(frameDt, waveField, supBoard, coastalAudio);
    coastalLife.update(frameDt, waveField, supBoard);
    boardHud.update(frameDt);
    coastalAudio.update(frameDt, supBoard.velocity.length(), supBoard.isRidingWave);
  }

  renderer.render(scene, camera);
});
