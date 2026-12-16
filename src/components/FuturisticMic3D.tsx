import React, { useEffect, useRef } from 'react';
import * as THREE from 'three';

export interface FuturisticMic3DProps {
  /** Ref holding live normalized audio amplitude (0..1) for smooth zero-re-render reactivity */
  audioLevelRef: React.MutableRefObject<number>;
  /** Whether the microphone is actively recording */
  isRecording: boolean;
  /** Whether an audio clip is currently playing back */
  isPlaying: boolean;
}

/**
 * Fallback 2D canvas glowing futuristic microphone if WebGL is unavailable.
 */
function startFallbackMicCanvas(
  mountEl: HTMLDivElement,
  audioLevelRef: React.MutableRefObject<number>,
  stateRef: React.MutableRefObject<{ isRecording: boolean; isPlaying: boolean }>
): () => void {
  const canvas = document.createElement('canvas');
  canvas.style.width = '100%';
  canvas.style.height = '100%';
  canvas.style.display = 'block';
  mountEl.appendChild(canvas);

  const ctx = canvas.getContext('2d');
  if (!ctx) {
    return () => {
      if (canvas.parentNode === mountEl) mountEl.removeChild(canvas);
    };
  }

  const resize = () => {
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const w = mountEl.clientWidth || 320;
    const h = mountEl.clientHeight || 320;
    canvas.width = w * dpr;
    canvas.height = h * dpr;
    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
  };
  resize();
  const ro = new ResizeObserver(resize);
  ro.observe(mountEl);

  let rafId = 0;
  const start = performance.now();

  const draw = (now: number) => {
    const t = (now - start) * 0.001;
    const w = mountEl.clientWidth || 320;
    const h = mountEl.clientHeight || 320;
    const cx = w / 2;
    const cy = h / 2;
    const amp = audioLevelRef.current;
    const { isRecording, isPlaying } = stateRef.current;

    ctx.clearRect(0, 0, w, h);

    // Outer ambient glow
    const glowR = Math.min(w, h) * (0.36 + amp * 0.08);
    const glow = ctx.createRadialGradient(cx, cy - 10, 8, cx, cy - 10, glowR);
    glow.addColorStop(
      0,
      isRecording
        ? 'rgba(246, 196, 83, 0.38)'
        : isPlaying
          ? 'rgba(139, 92, 246, 0.34)'
          : 'rgba(56, 189, 248, 0.3)'
    );
    glow.addColorStop(0.55, 'rgba(37, 99, 235, 0.14)');
    glow.addColorStop(1, 'rgba(2, 5, 16, 0)');
    ctx.fillStyle = glow;
    ctx.beginPath();
    ctx.arc(cx, cy - 10, glowR, 0, Math.PI * 2);
    ctx.fill();

    // Orbiting rings
    for (let i = 0; i < 3; i++) {
      ctx.save();
      ctx.translate(cx, cy - 14);
      ctx.rotate(t * (0.28 + i * 0.14) * (i % 2 === 0 ? 1 : -1) + i * 0.8);
      ctx.strokeStyle =
        i === 0
          ? 'rgba(56, 189, 248, 0.65)'
          : i === 1
            ? 'rgba(168, 85, 247, 0.55)'
            : 'rgba(245, 196, 83, 0.6)';
      ctx.lineWidth = 1.6;
      ctx.beginPath();
      ctx.ellipse(
        0,
        0,
        74 + i * 16 + amp * 12,
        24 + i * 6 + amp * 4,
        0,
        0,
        Math.PI * 2
      );
      ctx.stroke();
      ctx.restore();
    }

    // Floating microphone capsule
    const bob = Math.sin(t * 2.1) * 5;
    const capY = cy - 30 + bob;
    const grad = ctx.createLinearGradient(cx - 28, capY - 46, cx + 28, capY + 46);
    grad.addColorStop(0, '#bae6fd');
    grad.addColorStop(0.45, '#2563eb');
    grad.addColorStop(1, '#1e1b4b');

    ctx.fillStyle = grad;
    ctx.strokeStyle = isRecording ? '#ffd373' : '#7dd3fc';
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.roundRect(cx - 26, capY - 46, 52, 84, 26);
    ctx.fill();
    ctx.stroke();

    // Inner glowing golden core
    ctx.fillStyle = isRecording
      ? 'rgba(255, 211, 115, 0.92)'
      : 'rgba(246, 204, 104, 0.65)';
    ctx.beginPath();
    ctx.arc(cx, capY - 12, 10 + amp * 5, 0, Math.PI * 2);
    ctx.fill();

    // Cradle arc & stand
    ctx.strokeStyle = '#60a5fa';
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.arc(cx, capY + 12, 40, 0.1 * Math.PI, 0.9 * Math.PI);
    ctx.stroke();

    ctx.beginPath();
    ctx.moveTo(cx, capY + 52);
    ctx.lineTo(cx, capY + 86);
    ctx.moveTo(cx - 28, capY + 86);
    ctx.lineTo(cx + 28, capY + 86);
    ctx.stroke();

    rafId = window.requestAnimationFrame(draw);
  };

  rafId = window.requestAnimationFrame(draw);
  return () => {
    window.cancelAnimationFrame(rafId);
    ro.disconnect();
    if (canvas.parentNode === mountEl) mountEl.removeChild(canvas);
  };
}

/**
 * Interactive glowing 3D futuristic studio condenser microphone rendered with Three.js.
 * Features a dark titanium/sapphire chassis, radiant golden acoustic core,
 * electric-blue & violet holographic halo rings, and real-time audio reactivity.
 */
export const FuturisticMic3D: React.FC<FuturisticMic3DProps> = ({
  audioLevelRef,
  isRecording,
  isPlaying,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const stateRef = useRef({ isRecording, isPlaying });

  useEffect(() => {
    stateRef.current = { isRecording, isPlaying };
  }, [isRecording, isPlaying]);

  useEffect(() => {
    const mountEl = containerRef.current;
    if (!mountEl) return;

    const isSoftwareGl = (() => {
      try {
        const probe = document.createElement('canvas');
        const gl = probe.getContext('webgl2');
        if (!gl) return true;
        const ext = gl.getExtension('WEBGL_debug_renderer_info');
        const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
        const gpu = String(gl.getParameter(param));
        gl.getExtension('WEBGL_lose_context')?.loseContext();
        return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
      } catch {
        return true;
      }
    })();

    const width = mountEl.clientWidth || 340;
    const height = mountEl.clientHeight || 310;

    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({
        antialias: !isSoftwareGl,
        alpha: true,
        powerPreference: 'high-performance',
      });
    } catch {
      return startFallbackMicCanvas(mountEl, audioLevelRef, stateRef);
    }

    const pixelRatio = isSoftwareGl ? 1 : Math.min(window.devicePixelRatio, 2);
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.25;
    renderer.setPixelRatio(pixelRatio);
    renderer.setSize(width, height);
    renderer.setClearColor(0x000000, 0);

    renderer.domElement.style.width = '100%';
    renderer.domElement.style.height = '100%';
    renderer.domElement.style.display = 'block';
    mountEl.appendChild(renderer.domElement);

    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(36, width / height, 0.1, 60);
    camera.position.set(0, 0.35, 6.2);
    camera.lookAt(0, 0.05, 0);

    // Three-point futuristic studio lighting: electric cyan key, violet rim, warm golden accent
    const ambient = new THREE.AmbientLight('#4f6ea8', 0.9);
    scene.add(ambient);

    const cyanKey = new THREE.PointLight('#38bdf8', 24, 18, 1.6);
    cyanKey.position.set(-3.2, 2.6, 3.8);
    scene.add(cyanKey);

    const violetRim = new THREE.PointLight('#a855f7', 22, 18, 1.6);
    violetRim.position.set(3.4, 1.4, -2.5);
    scene.add(violetRim);

    const goldCoreLight = new THREE.PointLight('#ffd373', 14, 10, 1.8);
    goldCoreLight.position.set(0, 0.65, 1.2);
    scene.add(goldCoreLight);

    const bottomFill = new THREE.PointLight('#2563eb', 10, 12, 1.7);
    bottomFill.position.set(0, -2.8, 2.2);
    scene.add(bottomFill);

    const geometries: THREE.BufferGeometry[] = [];
    const materials: THREE.Material[] = [];

    const trackGeo = <T extends THREE.BufferGeometry>(g: T): T => {
      geometries.push(g);
      return g;
    };
    const trackMat = <T extends THREE.Material>(m: T): T => {
      materials.push(m);
      return m;
    };

    // Shared sculptural materials
    const darkTitaniumMat = trackMat(
      new THREE.MeshStandardMaterial({
        color: '#0e1b3d',
        metalness: 0.86,
        roughness: 0.24,
        emissive: '#071433',
        emissiveIntensity: 0.5,
      })
    );

    const brushedSteelMat = trackMat(
      new THREE.MeshStandardMaterial({
        color: '#7ab8f5',
        metalness: 0.9,
        roughness: 0.2,
        emissive: '#1d4ed8',
        emissiveIntensity: 0.32,
      })
    );

    const goldMetalMat = trackMat(
      new THREE.MeshStandardMaterial({
        color: '#f6cc6b',
        metalness: 0.92,
        roughness: 0.18,
        emissive: '#d97706',
        emissiveIntensity: 0.38,
      })
    );

    const capsuleGlassMat = trackMat(
      new THREE.MeshPhysicalMaterial({
        color: '#1e40af',
        metalness: 0.1,
        roughness: 0.12,
        transmission: 0.45,
        transparent: true,
        opacity: 0.68,
        emissive: '#0284c7',
        emissiveIntensity: 0.32,
      })
    );

    const coreEmissiveMat = trackMat(
      new THREE.MeshStandardMaterial({
        color: '#fff3c4',
        emissive: '#fbbf24',
        emissiveIntensity: 1.8,
        roughness: 0.15,
        metalness: 0.4,
      })
    );

    const cyanGlowMat = trackMat(
      new THREE.MeshBasicMaterial({
        color: '#38bdf8',
        transparent: true,
        opacity: 0.85,
        blending: THREE.AdditiveBlending,
      })
    );

    const violetGlowMat = trackMat(
      new THREE.MeshBasicMaterial({
        color: '#c084fc',
        transparent: true,
        opacity: 0.72,
        blending: THREE.AdditiveBlending,
      })
    );

    const goldGlowMat = trackMat(
      new THREE.MeshBasicMaterial({
        color: '#ffd373',
        transparent: true,
        opacity: 0.82,
        blending: THREE.AdditiveBlending,
      })
    );

    const micRoot = new THREE.Group();
    micRoot.position.y = -0.15;
    scene.add(micRoot);

    const micAssembly = new THREE.Group();
    micRoot.add(micAssembly);

    // 1. Lower Body Barrel
    const lowerBody = new THREE.Mesh(
      trackGeo(new THREE.CylinderGeometry(0.46, 0.4, 0.85, 36)),
      darkTitaniumMat
    );
    lowerBody.position.y = 0.02;
    micAssembly.add(lowerBody);

    // Bottom Rounded Cap
    const bottomCap = new THREE.Mesh(
      trackGeo(
        new THREE.SphereGeometry(0.4, 32, 16, 0, Math.PI * 2, Math.PI / 2, Math.PI / 2)
      ),
      darkTitaniumMat
    );
    bottomCap.position.y = -0.4;
    micAssembly.add(bottomCap);

    // Mid Golden Accent Collar
    const goldCollar = new THREE.Mesh(
      trackGeo(new THREE.TorusGeometry(0.47, 0.036, 16, 48)),
      goldMetalMat
    );
    goldCollar.rotation.x = Math.PI / 2;
    goldCollar.position.y = 0.46;
    micAssembly.add(goldCollar);

    // Glowing Cyan Status Ring on Chassis
    const statusRing = new THREE.Mesh(
      trackGeo(new THREE.TorusGeometry(0.45, 0.022, 14, 48)),
      cyanGlowMat
    );
    statusRing.rotation.x = Math.PI / 2;
    statusRing.position.y = 0.14;
    micAssembly.add(statusRing);

    // 2. Upper Translucent Acoustic Capsule Shell + Glowing Wire Grille
    const capsuleCylinder = new THREE.Mesh(
      trackGeo(new THREE.CylinderGeometry(0.46, 0.46, 0.72, 36)),
      capsuleGlassMat
    );
    capsuleCylinder.position.y = 0.84;
    micAssembly.add(capsuleCylinder);

    const capsuleDome = new THREE.Mesh(
      trackGeo(new THREE.SphereGeometry(0.46, 36, 20, 0, Math.PI * 2, 0, Math.PI / 2)),
      capsuleGlassMat
    );
    capsuleDome.position.y = 1.2;
    micAssembly.add(capsuleDome);

    // Precision Acoustic Grille Rib Rings
    for (let r = 0; r < 6; r++) {
      const y = 0.58 + r * 0.125;
      const rib = new THREE.Mesh(
        trackGeo(new THREE.TorusGeometry(0.468, 0.011, 10, 48)),
        r % 2 === 0 ? brushedSteelMat : cyanGlowMat
      );
      rib.rotation.x = Math.PI / 2;
      rib.position.y = y;
      micAssembly.add(rib);
    }

    // Vertical Structural Capsule Struts
    for (let s = 0; s < 4; s++) {
      const angle = (s * Math.PI) / 2 + Math.PI / 4;
      const strut = new THREE.Mesh(
        trackGeo(new THREE.CylinderGeometry(0.018, 0.018, 0.78, 10)),
        brushedSteelMat
      );
      strut.position.set(Math.cos(angle) * 0.47, 0.86, Math.sin(angle) * 0.47);
      micAssembly.add(strut);
    }

    // 3. Suspended Radiant Golden Diaphragm Core (pulses with live voice amplitude!)
    const acousticCore = new THREE.Mesh(
      trackGeo(new THREE.OctahedronGeometry(0.22, 2)),
      coreEmissiveMat
    );
    acousticCore.position.y = 0.92;
    micAssembly.add(acousticCore);

    const coreHalo = new THREE.Mesh(
      trackGeo(new THREE.TorusGeometry(0.3, 0.014, 12, 42)),
      goldGlowMat
    );
    coreHalo.position.y = 0.92;
    micAssembly.add(coreHalo);

    // 4. Studio Cradle Yoke & Floating Pedestal
    const cradleArc = new THREE.Mesh(
      trackGeo(new THREE.TorusGeometry(0.68, 0.042, 16, 54, Math.PI)),
      brushedSteelMat
    );
    cradleArc.rotation.z = Math.PI;
    cradleArc.position.y = 0.05;
    micAssembly.add(cradleArc);

    // Left & Right Golden Pivot Knobs
    for (const dir of [-1, 1]) {
      const knob = new THREE.Mesh(
        trackGeo(new THREE.CylinderGeometry(0.085, 0.085, 0.18, 20)),
        goldMetalMat
      );
      knob.rotation.z = Math.PI / 2;
      knob.position.set(dir * 0.64, 0.05, 0);
      micAssembly.add(knob);
    }

    // Stand Stem
    const stem = new THREE.Mesh(
      trackGeo(new THREE.CylinderGeometry(0.055, 0.075, 0.65, 20)),
      darkTitaniumMat
    );
    stem.position.y = -0.94;
    micAssembly.add(stem);

    // Sleek Circular Glowing Pedestal Base
    const baseDisc = new THREE.Mesh(
      trackGeo(new THREE.CylinderGeometry(0.62, 0.74, 0.14, 48)),
      darkTitaniumMat
    );
    baseDisc.position.y = -1.28;
    micAssembly.add(baseDisc);

    const baseGlowRing = new THREE.Mesh(
      trackGeo(new THREE.TorusGeometry(0.68, 0.022, 14, 64)),
      cyanGlowMat
    );
    baseGlowRing.rotation.x = Math.PI / 2;
    baseGlowRing.position.y = -1.24;
    micAssembly.add(baseGlowRing);

    // 5. Three Concentric Holographic Sound Halo Rings orbiting the capsule
    const haloGroup = new THREE.Group();
    haloGroup.position.y = 0.65;
    micRoot.add(haloGroup);

    const halo1 = new THREE.Mesh(
      trackGeo(new THREE.TorusGeometry(1.18, 0.018, 12, 84)),
      cyanGlowMat
    );
    halo1.rotation.set(Math.PI * 0.44, 0.22, 0);
    haloGroup.add(halo1);

    const halo2 = new THREE.Mesh(
      trackGeo(new THREE.TorusGeometry(1.44, 0.015, 12, 84)),
      violetGlowMat
    );
    halo2.rotation.set(Math.PI * 0.56, -0.34, 0.18);
    haloGroup.add(halo2);

    const halo3 = new THREE.Mesh(
      trackGeo(new THREE.TorusGeometry(1.66, 0.012, 12, 84)),
      goldGlowMat
    );
    halo3.rotation.set(Math.PI * 0.49, 0.12, -0.28);
    haloGroup.add(halo3);

    // 6. Floating Acoustic Sparkle Particles Orbiting the 3D Microphone
    const sparkCount = 180;
    const sparkPos = new Float32Array(sparkCount * 3);
    const sparkCol = new Float32Array(sparkCount * 3);
    const cCyan = new THREE.Color('#38bdf8');
    const cViolet = new THREE.Color('#c084fc');
    const cGold = new THREE.Color('#ffd373');
    const tmp = new THREE.Color();

    let seed = 1729;
    const rand = () => {
      seed = (seed * 16807) % 2147483647;
      return (seed - 1) / 2147483646;
    };

    for (let i = 0; i < sparkCount; i++) {
      const r = 1.05 + rand() * 1.1;
      const theta = rand() * Math.PI * 2;
      const y = (rand() - 0.35) * 2.5;
      sparkPos[i * 3] = Math.cos(theta) * r;
      sparkPos[i * 3 + 1] = y;
      sparkPos[i * 3 + 2] = Math.sin(theta) * r;

      const roll = rand();
      if (roll < 0.48) tmp.copy(cCyan);
      else if (roll < 0.78) tmp.copy(cViolet);
      else tmp.copy(cGold);

      sparkCol[i * 3] = tmp.r;
      sparkCol[i * 3 + 1] = tmp.g;
      sparkCol[i * 3 + 2] = tmp.b;
    }

    const sparkGeo = trackGeo(new THREE.BufferGeometry());
    sparkGeo.setAttribute('position', new THREE.BufferAttribute(sparkPos, 3));
    sparkGeo.setAttribute('color', new THREE.BufferAttribute(sparkCol, 3));

    const sparkMat = trackMat(
      new THREE.PointsMaterial({
        size: 0.055,
        vertexColors: true,
        transparent: true,
        opacity: 0.86,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
      })
    );
    const sparks = new THREE.Points(sparkGeo, sparkMat);
    micRoot.add(sparks);

    const onResize = () => {
      if (!mountEl) return;
      const w = mountEl.clientWidth || 340;
      const h = mountEl.clientHeight || 310;
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h);
    };
    const ro = new ResizeObserver(onResize);
    ro.observe(mountEl);

    const clock = new THREE.Clock();
    let frameId = 0;
    let disposed = false;
    let smoothedAmp = 0;

    const afterDraw = (cb: () => void) => {
      if (disposed) return;
      const gl = renderer.getContext() as WebGL2RenderingContext;
      const sync = gl.fenceSync?.(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
      if (!sync) {
        frameId = window.setTimeout(cb, 28);
        return;
      }
      gl.flush();
      const poll = () => {
        if (disposed) {
          gl.deleteSync(sync);
          return;
        }
        const st = gl.getSyncParameter(sync, gl.SYNC_STATUS);
        if (st === gl.UNSIGNALED) {
          frameId = window.setTimeout(poll, 4);
        } else {
          gl.deleteSync(sync);
          frameId = window.setTimeout(cb, 24);
        }
      };
      frameId = window.setTimeout(poll, 4);
    };

    const tick = () => {
      if (disposed) return;
      const delta = Math.min(clock.getDelta(), 0.05);
      const t = clock.getElapsedTime();
      const { isRecording: rec, isPlaying: play } = stateRef.current;

      const rawAmp = audioLevelRef.current;
      smoothedAmp = THREE.MathUtils.damp(smoothedAmp, rawAmp, 9, delta);
      const activeBoost = rec ? 0.34 : play ? 0.22 : 0.0;
      const energy = Math.min(1, smoothedAmp * 1.45 + activeBoost);

      // Gentle levitation and subtle sculpted rotation
      micAssembly.position.y = Math.sin(t * 1.8) * 0.075;
      micAssembly.rotation.y = Math.sin(t * 0.55) * 0.38;
      micAssembly.rotation.z = Math.cos(t * 0.7) * 0.035;

      // Pulsing golden acoustic core inside the glass capsule
      const coreScale = 1 + energy * 0.36 + Math.sin(t * 3.8) * 0.04;
      acousticCore.scale.setScalar(coreScale);
      acousticCore.rotation.y = t * (1.2 + energy * 2.4);
      acousticCore.rotation.x = t * 0.7;
      coreEmissiveMat.emissiveIntensity = 1.65 + energy * 2.8;
      goldCoreLight.intensity = 12 + energy * 24;

      coreHalo.rotation.x = t * 1.8;
      coreHalo.rotation.y = t * 1.3;

      // Expanding reactive orbital sound rings
      const ringScale1 = 1 + energy * 0.16 + Math.sin(t * 2.2) * 0.025;
      const ringScale2 = 1 + energy * 0.22 + Math.cos(t * 1.8) * 0.03;
      const ringScale3 = 1 + energy * 0.28 + Math.sin(t * 1.5 + 1.2) * 0.03;

      halo1.scale.setScalar(ringScale1);
      halo1.rotation.z = t * (0.45 + energy * 0.9);
      halo2.scale.setScalar(ringScale2);
      halo2.rotation.z = -t * (0.36 + energy * 0.75);
      halo3.scale.setScalar(ringScale3);
      halo3.rotation.z = t * (0.28 + energy * 0.65);

      // Shift status ring energy when recording vs playing vs idle
      cyanGlowMat.opacity = 0.72 + energy * 0.28;
      goldGlowMat.opacity = rec ? 0.96 : 0.68 + energy * 0.25;
      violetGlowMat.opacity = play ? 0.94 : 0.65 + energy * 0.22;

      sparks.rotation.y = t * (0.22 + energy * 0.55);
      sparks.position.y = Math.sin(t * 1.2) * 0.06;

      renderer.render(scene, camera);

      if (isSoftwareGl) {
        afterDraw(tick);
      } else {
        frameId = window.requestAnimationFrame(tick);
      }
    };

    tick();

    return () => {
      disposed = true;
      window.cancelAnimationFrame(frameId);
      window.clearTimeout(frameId);
      ro.disconnect();

      for (const g of geometries) g.dispose();
      for (const m of materials) m.dispose();
      renderer.dispose();
      if (renderer.domElement.parentNode === mountEl) {
        mountEl.removeChild(renderer.domElement);
      }
    };
  }, [audioLevelRef]);

  return (
    <div
      ref={containerRef}
      aria-hidden="true"
      className="w-full h-full pointer-events-none select-none"
    />
  );
};
