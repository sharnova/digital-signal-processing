import React, { useEffect, useRef } from 'react';
import * as THREE from 'three';

export interface RamanujanWave3DProps {
  harmonicMode?: number;
}

/**
 * Vertex shader crafting a continuously rolling 3D silk/mesh sound-wave ribbon:
 * - Sweeping electric-blue crest surging on the left beneath Ramanujan's shoulders
 * - Luminous golden-edged central trough continuously undulating in 3D depth
 * - Vivid violet & cyan double-crests rolling smoothly across the right
 */
const RIBBON_VERTEX_SHADER = /* glsl */ `
  uniform float uTime;
  uniform float uPhaseOffset;
  uniform float uAmplitude;
  uniform float uFreqScale;
  uniform float uHarmonicBoost;

  varying vec2 vUv;
  varying float vCrest;
  varying float vHorizontal;

  void main() {
    vUv = uv;
    vec3 pos = position;

    float nx = (uv.x - 0.5) * 2.0; // -1 (left) .. +1 (right)
    float ny = (uv.y - 0.5) * 2.0;
    vHorizontal = uv.x;

    // Breathing reference silhouette so the left & right crests visibly rise and roll
    float leftPulse = 0.82 + 0.24 * sin(uTime * 1.45 + uPhaseOffset);
    float rightPulse = 0.85 + 0.24 * cos(uTime * 1.32 - uPhaseOffset * 0.8);
    float leftSwell = exp(-pow((nx + 0.62) * 2.15, 2.0)) * 0.9 * leftPulse;
    float rightSwell = exp(-pow((nx - 0.56) * 2.05, 2.0)) * 0.95 * rightPulse;
    float centerDip = -exp(-pow((nx - 0.04) * 2.35, 2.0)) * (0.36 + 0.12 * sin(uTime * 1.7));

    // Dynamic traveling wave harmonics creating unmistakable continuous flow
    float flow =
      sin(pos.x * 0.44 * uFreqScale - uTime * 1.65 + uPhaseOffset) * 1.04 +
      cos(pos.x * 0.84 * uFreqScale - uTime * 2.15 + ny * 2.25 + uPhaseOffset) * 0.48 +
      sin(pos.x * 1.48 * uFreqScale - uTime * 2.85 - ny * 2.8) * (0.18 + uHarmonicBoost * 0.07);

    // 3D ribbon torsion twist so the mesh visibly turns and breathes in perspective
    float twist = sin(pos.x * 0.36 - uTime * 1.25 + uPhaseOffset) * ny * 1.15;

    float yDisp = (flow + leftSwell + rightSwell + centerDip) * uAmplitude + twist * 0.68;
    pos.y += yDisp;
    pos.z += cos(pos.x * 0.38 - uTime * 1.35 + ny * 2.05 + uPhaseOffset) * 0.92;

    vCrest = smoothstep(-0.35, 1.45, yDisp);

    gl_Position = projectionMatrix * modelViewMatrix * vec4(pos, 1.0);
  }
`;

const RIBBON_FRAGMENT_SHADER = /* glsl */ `
  uniform float uTime;
  uniform vec3 uColorLeft;
  uniform vec3 uColorCenter;
  uniform vec3 uColorRight;
  uniform vec3 uColorGold;
  uniform float uOpacity;

  varying vec2 vUv;
  varying float vCrest;
  varying float vHorizontal;

  void main() {
    // Crisp flowing harmonic fiber strands + dotted matrix shimmer gliding along X
    float strandWave = sin(vUv.x * 11.0 - uTime * 2.4) * 0.95;
    float linePattern = abs(sin((vUv.y * 28.0) * 3.14159265 + strandWave));
    float silkLines = pow(1.0 - linePattern, 3.8);

    float crossPattern = abs(sin((vUv.x * 110.0 - uTime * 6.4) * 3.14159265));
    float microDots = pow(1.0 - crossPattern, 2.8) * silkLines;

    // Color choreography: electric cyan-blue left -> sapphire/gold center -> vivid violet-blue right
    vec3 leftToMid = mix(uColorLeft, uColorCenter, smoothstep(0.12, 0.52, vHorizontal));
    vec3 baseColor = mix(leftToMid, uColorRight, smoothstep(0.45, 0.86, vHorizontal));

    // Traveling luminous energy surge gliding continuously left-to-right across the ribbon
    float pulsePos1 = fract(uTime * 0.22);
    float pulsePos2 = fract(uTime * 0.22 + 0.5);
    float energyPulse =
      exp(-pow((vUv.x - pulsePos1) * 9.5, 2.0)) +
      exp(-pow((vUv.x - pulsePos2) * 11.0, 2.0)) * 0.72;

    // Radiant golden spine highlight sweeping along the ribbon crest
    float spineMask = exp(-pow((vUv.y - 0.72) * 7.0, 2.0));
    float goldShimmer =
      (0.5 + 0.5 * sin(vUv.x * 8.5 - uTime * 2.55)) *
      spineMask *
      (0.45 + 0.55 * vCrest);
    vec3 finalColor = mix(baseColor, uColorGold, clamp(goldShimmer * 0.96, 0.0, 0.96));

    // Hot white-cyan sheen + traveling light pulse
    finalColor += vec3(0.58, 0.88, 1.0) * (silkLines * 0.48 + microDots * 0.62);
    finalColor += mix(vec3(0.45, 0.88, 1.0), uColorGold, spineMask) * energyPulse * (0.42 + silkLines * 0.65);

    float edgeX = smoothstep(0.0, 0.055, vUv.x) * smoothstep(1.0, 0.945, vUv.x);
    float edgeY = smoothstep(0.0, 0.14, vUv.y) * smoothstep(1.0, 0.86, vUv.y);
    float alpha =
      edgeX *
      edgeY *
      (0.16 + silkLines * 0.76 + microDots * 0.42 + spineMask * 0.36 + energyPulse * 0.26) *
      uOpacity;

    gl_FragColor = vec4(finalColor, clamp(alpha, 0.0, 1.0));
  }
`;

const FILAMENT_VERTEX_SHADER = /* glsl */ `
  uniform float uTime;
  uniform float uStrandIndex;
  uniform float uHarmonicBoost;

  varying float vProgress;
  varying float vGlow;

  void main() {
    vec3 pos = position;
    float t = (pos.x + 16.0) / 32.0;
    vProgress = t;
    float nx = (t - 0.5) * 2.0;

    float phase = uStrandIndex * 0.68;
    float leftPulse = 0.82 + 0.24 * sin(uTime * 1.45 + phase * 0.4);
    float rightPulse = 0.85 + 0.24 * cos(uTime * 1.32 - phase * 0.3);
    float leftSwell = exp(-pow((nx + 0.62) * 2.15, 2.0)) * 0.9 * leftPulse;
    float rightSwell = exp(-pow((nx - 0.56) * 2.05, 2.0)) * 0.95 * rightPulse;
    float centerDip = -exp(-pow((nx - 0.04) * 2.35, 2.0)) * (0.36 + 0.12 * sin(uTime * 1.7));

    float yWave =
      sin(pos.x * 0.44 - uTime * 1.65 + phase) * 1.05 +
      cos(pos.x * 0.86 - uTime * 2.15 + phase * 1.2) * 0.46 +
      sin(pos.x * 1.5 - uTime * 2.85 - phase) * (0.18 + uHarmonicBoost * 0.07) +
      leftSwell + rightSwell + centerDip;

    pos.y += yWave * 1.02 + (uStrandIndex - 3.5) * 0.14;
    pos.z += cos(pos.x * 0.36 - uTime * 1.35 + phase) * 0.94;

    vGlow = smoothstep(-0.35, 1.35, yWave);
    gl_Position = projectionMatrix * modelViewMatrix * vec4(pos, 1.0);
  }
`;

const FILAMENT_FRAGMENT_SHADER = /* glsl */ `
  uniform float uTime;
  uniform float uStrandIndex;
  uniform vec3 uColorLeft;
  uniform vec3 uColorRight;
  uniform vec3 uColorPeak;
  uniform float uAlpha;

  varying float vProgress;
  varying float vGlow;

  void main() {
    float edgeFade = smoothstep(0.0, 0.05, vProgress) * smoothstep(1.0, 0.95, vProgress);
    vec3 base = mix(uColorLeft, uColorRight, smoothstep(0.22, 0.82, vProgress));

    // Bright traveling light comet racing smoothly along each harmonic filament
    float cometPos = fract(uTime * (0.28 + uStrandIndex * 0.025) + uStrandIndex * 0.17);
    float comet = exp(-pow((vProgress - cometPos) * 14.0, 2.0));

    vec3 col = mix(base, uColorPeak, clamp(vGlow * 0.62 + comet * 0.9, 0.0, 1.0));
    float finalAlpha = edgeFade * clamp(uAlpha + comet * 0.45, 0.0, 1.0);
    gl_FragColor = vec4(col, finalAlpha);
  }
`;

const PARTICLE_VERTEX_SHADER = /* glsl */ `
  uniform float uTime;
  uniform float uPixelRatio;
  uniform float uHarmonicBoost;

  attribute float aScale;
  attribute float aPhase;
  attribute float aLane;
  attribute vec3 aColor;

  varying vec3 vColor;
  varying float vAlpha;

  void main() {
    vec3 pos = position;

    float span = 32.0;
    float flowX = mod(pos.x + uTime * (1.15 + aLane * 0.85) + span * 0.5, span) - span * 0.5;
    pos.x = flowX;

    float nx = flowX / 16.0;
    float leftPulse = 0.82 + 0.24 * sin(uTime * 1.45);
    float rightPulse = 0.85 + 0.24 * cos(uTime * 1.32);
    float leftSwell = exp(-pow((nx + 0.62) * 2.15, 2.0)) * 0.9 * leftPulse;
    float rightSwell = exp(-pow((nx - 0.56) * 2.05, 2.0)) * 0.95 * rightPulse;
    float centerDip = -exp(-pow((nx - 0.04) * 2.35, 2.0)) * (0.36 + 0.12 * sin(uTime * 1.7));

    float waveY =
      sin(flowX * 0.44 - uTime * 1.65 + aPhase * 0.65) * 1.04 +
      cos(flowX * 0.84 - uTime * 2.15 + aLane * 2.2) * 0.46 +
      sin(flowX * 1.48 - uTime * 2.8) * (0.18 + uHarmonicBoost * 0.07) +
      leftSwell + rightSwell + centerDip;

    float drift = pos.y + sin(uTime * 1.4 + aPhase * 6.2831) * 0.28;
    pos.y = waveY + drift;
    pos.z += cos(flowX * 0.38 - uTime * 1.35 + aPhase) * 0.92;

    vec4 mvPosition = modelViewMatrix * vec4(pos, 1.0);
    gl_Position = projectionMatrix * mvPosition;

    float depthScale = 210.0 / max(2.2, -mvPosition.z);
    gl_PointSize = clamp(aScale * depthScale * uPixelRatio, 1.5, 22.0);

    float edgeFade = smoothstep(1.0, 0.86, abs(nx));
    float twinkle = 0.55 + 0.45 * sin(uTime * 3.1 + aPhase * 12.56);
    vColor = aColor;
    vAlpha = edgeFade * twinkle;
  }
`;

const PARTICLE_FRAGMENT_SHADER = /* glsl */ `
  varying vec3 vColor;
  varying float vAlpha;

  void main() {
    vec2 centered = gl_PointCoord - vec2(0.5);
    float dist = length(centered);
    if (dist > 0.5) discard;

    float core = smoothstep(0.5, 0.04, dist);
    float hotCenter = pow(smoothstep(0.3, 0.0, dist), 2.1);
    vec3 color = vColor + vec3(0.48) * hotCenter;
    gl_FragColor = vec4(color, core * core * vAlpha * 0.96);
  }
`;

/**
 * Fallback 2D Canvas 3D-projected ribbon renderer only used if WebGL cannot be initialized,
 * ensuring the wave is ALWAYS a live continuous animation and never blank or static.
 */
function startFallbackWaveCanvas(
  mountEl: HTMLDivElement,
  harmonicModeRef: React.MutableRefObject<number>,
  speedScale: number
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
    const w = mountEl.clientWidth || window.innerWidth;
    const h = mountEl.clientHeight || 220;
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
    const t = (now - start) * 0.001 * speedScale;
    const w = mountEl.clientWidth || window.innerWidth;
    const h = mountEl.clientHeight || 220;
    const boost = 0.25 + harmonicModeRef.current * 0.22;

    ctx.clearRect(0, 0, w, h);
    ctx.globalCompositeOperation = 'lighter';

    const strands = 18;
    const steps = 140;

    for (let s = 0; s < strands; s++) {
      const frac = s / (strands - 1);
      const isGold = s === 7 || s === 8;
      const grad = ctx.createLinearGradient(0, 0, w, 0);
      if (isGold) {
        grad.addColorStop(0, 'rgba(56, 189, 248, 0.2)');
        grad.addColorStop(0.35, 'rgba(255, 211, 115, 0.85)');
        grad.addColorStop(0.65, 'rgba(255, 236, 179, 0.9)');
        grad.addColorStop(1, 'rgba(168, 85, 247, 0.25)');
      } else {
        grad.addColorStop(0, 'rgba(0, 200, 255, 0.08)');
        grad.addColorStop(0.22, 'rgba(34, 211, 238, 0.58)');
        grad.addColorStop(0.55, 'rgba(99, 102, 241, 0.52)');
        grad.addColorStop(0.82, 'rgba(168, 85, 247, 0.62)');
        grad.addColorStop(1, 'rgba(56, 189, 248, 0.08)');
      }

      ctx.strokeStyle = grad;
      ctx.lineWidth = isGold ? 1.8 : 1.0;
      ctx.beginPath();

      for (let i = 0; i <= steps; i++) {
        const u = i / steps;
        const x = u * w;
        const nx = (u - 0.5) * 2;
        const leftSwell = Math.exp(-Math.pow((nx + 0.62) * 2.15, 2)) * 34;
        const rightSwell = Math.exp(-Math.pow((nx - 0.56) * 2.05, 2)) * 36;
        const phase = frac * 2.4;
        const y =
          h * 0.54 -
          (leftSwell + rightSwell) * 0.55 +
          Math.sin(u * 10 - t * 1.9 + phase) * (24 + frac * 12) +
          Math.cos(u * 18 - t * 2.5 - phase) * (10 + boost * 8) +
          (frac - 0.5) * 38;

        if (i === 0) ctx.moveTo(x, y);
        else ctx.lineTo(x, y);
      }
      ctx.stroke();
    }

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
 * Full-width animated Three.js 3D flowing sound-wave ribbon with electric blue,
 * vivid violet, and glowing golden crest strands + continuously streaming particles.
 */
export const RamanujanWave3D: React.FC<RamanujanWave3DProps> = ({
  harmonicMode = 0,
}) => {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const harmonicModeRef = useRef<number>(harmonicMode);

  useEffect(() => {
    harmonicModeRef.current = harmonicMode;
  }, [harmonicMode]);

  useEffect(() => {
    const mountEl = containerRef.current;
    if (!mountEl) return;

    const isSoftwareGl = (() => {
      try {
        const probeCanvas = document.createElement('canvas');
        const gl = probeCanvas.getContext('webgl2');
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

    const prefersReducedMotion = window.matchMedia(
      '(prefers-reduced-motion: reduce)'
    ).matches;
    const motionSpeed = prefersReducedMotion ? 0.45 : 1.0;

    const width = mountEl.clientWidth || window.innerWidth;
    const height = mountEl.clientHeight || 240;

    let renderer: THREE.WebGLRenderer;
    try {
      renderer = new THREE.WebGLRenderer({
        antialias: !isSoftwareGl,
        alpha: true,
        powerPreference: 'high-performance',
      });
    } catch {
      return startFallbackWaveCanvas(mountEl, harmonicModeRef, motionSpeed);
    }

    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(42, width / height, 0.1, 100);
    camera.position.set(0, 1.05, 11.2);
    camera.lookAt(0, -0.04, 0);

    const pixelRatio = isSoftwareGl ? 1 : Math.min(window.devicePixelRatio, 2);
    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.24;
    renderer.setPixelRatio(pixelRatio);
    renderer.setSize(width, height);
    renderer.setClearColor(0x000000, 0);

    renderer.domElement.style.width = '100%';
    renderer.domElement.style.height = '100%';
    renderer.domElement.style.display = 'block';
    mountEl.appendChild(renderer.domElement);

    const waveGroup = new THREE.Group();
    waveGroup.rotation.x = -0.14;
    waveGroup.position.y = -0.1;
    scene.add(waveGroup);

    const geometriesToDispose: THREE.BufferGeometry[] = [];
    const materialsToDispose: THREE.Material[] = [];

    // 1. Primary Flowing Electric-Blue -> Violet Mesh Ribbon (main hero wave)
    const mainRibbonGeo = new THREE.PlaneGeometry(32, 3.8, 220, 38);
    mainRibbonGeo.rotateX(-Math.PI * 0.34);
    geometriesToDispose.push(mainRibbonGeo);

    const mainRibbonMat = new THREE.ShaderMaterial({
      uniforms: {
        uTime: { value: 0 },
        uPhaseOffset: { value: 0.0 },
        uAmplitude: { value: 1.02 },
        uFreqScale: { value: 1.0 },
        uHarmonicBoost: { value: 0.25 },
        uColorLeft: { value: new THREE.Color('#00d2ff') },
        uColorCenter: { value: new THREE.Color('#2563eb') },
        uColorRight: { value: new THREE.Color('#9333ea') },
        uColorGold: { value: new THREE.Color('#ffd373') },
        uOpacity: { value: 0.94 },
      },
      vertexShader: RIBBON_VERTEX_SHADER,
      fragmentShader: RIBBON_FRAGMENT_SHADER,
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
    });
    materialsToDispose.push(mainRibbonMat);

    const mainRibbon = new THREE.Mesh(mainRibbonGeo, mainRibbonMat);
    mainRibbon.position.set(0, 0.06, 0.48);
    waveGroup.add(mainRibbon);

    // 2. Secondary Counter-Flow Violet & Electric-Blue Depth Layer
    const depthRibbonGeo = new THREE.PlaneGeometry(32, 4.3, 180, 30);
    depthRibbonGeo.rotateX(-Math.PI * 0.28);
    geometriesToDispose.push(depthRibbonGeo);

    const depthRibbonMat = new THREE.ShaderMaterial({
      uniforms: {
        uTime: { value: 0 },
        uPhaseOffset: { value: 2.1 },
        uAmplitude: { value: 0.9 },
        uFreqScale: { value: 0.86 },
        uHarmonicBoost: { value: 0.25 },
        uColorLeft: { value: new THREE.Color('#1d4ed8') },
        uColorCenter: { value: new THREE.Color('#7c3aed') },
        uColorRight: { value: new THREE.Color('#38bdf8') },
        uColorGold: { value: new THREE.Color('#f5be52') },
        uOpacity: { value: 0.68 },
      },
      vertexShader: RIBBON_VERTEX_SHADER,
      fragmentShader: RIBBON_FRAGMENT_SHADER,
      transparent: true,
      depthWrite: false,
      side: THREE.DoubleSide,
      blending: THREE.AdditiveBlending,
    });
    materialsToDispose.push(depthRibbonMat);

    const depthRibbon = new THREE.Mesh(depthRibbonGeo, depthRibbonMat);
    depthRibbon.position.set(0, -0.18, -1.0);
    waveGroup.add(depthRibbon);

    // 3. Eight Glowing Harmonic Edge Filaments with Traveling Light Comets
    const filamentMats: THREE.ShaderMaterial[] = [];
    const filamentCount = 8;
    const filamentSegments = 210;

    for (let i = 0; i < filamentCount; i++) {
      const points = new Float32Array((filamentSegments + 1) * 3);
      for (let s = 0; s <= filamentSegments; s++) {
        const x = -16 + (s / filamentSegments) * 32;
        const z = (i - 3.5) * 0.34;
        points[s * 3] = x;
        points[s * 3 + 1] = 0;
        points[s * 3 + 2] = z;
      }

      const lineGeo = new THREE.BufferGeometry();
      lineGeo.setAttribute('position', new THREE.BufferAttribute(points, 3));
      geometriesToDispose.push(lineGeo);

      const isGold = i === 3 || i === 4;
      const isViolet = i === 1 || i === 6;

      const lineMat = new THREE.ShaderMaterial({
        uniforms: {
          uTime: { value: 0 },
          uStrandIndex: { value: i },
          uHarmonicBoost: { value: 0.25 },
          uColorLeft: {
            value: new THREE.Color(
              isGold ? '#ffcf6b' : isViolet ? '#a855f7' : '#22d3ee'
            ),
          },
          uColorRight: {
            value: new THREE.Color(
              isGold ? '#ffe9a8' : isViolet ? '#c084fc' : '#60a5fa'
            ),
          },
          uColorPeak: {
            value: new THREE.Color(isGold ? '#fff9db' : '#e0f2fe'),
          },
          uAlpha: { value: isGold ? 0.94 : 0.72 },
        },
        vertexShader: FILAMENT_VERTEX_SHADER,
        fragmentShader: FILAMENT_FRAGMENT_SHADER,
        transparent: true,
        depthWrite: false,
        blending: THREE.AdditiveBlending,
      });
      materialsToDispose.push(lineMat);
      filamentMats.push(lineMat);

      waveGroup.add(new THREE.Line(lineGeo, lineMat));
    }

    // 4. 3,600 Streaming Bokeh Particles (Electric Blue, Vivid Violet & Golden Sparkles)
    const particleCount = 3600;
    const pPositions = new Float32Array(particleCount * 3);
    const pScales = new Float32Array(particleCount);
    const pPhases = new Float32Array(particleCount);
    const pLanes = new Float32Array(particleCount);
    const pColors = new Float32Array(particleCount * 3);

    const cCyan = new THREE.Color('#38bdf8');
    const cBlue = new THREE.Color('#2563eb');
    const cViolet = new THREE.Color('#c084fc');
    const cGold = new THREE.Color('#ffd36e');
    const tmpColor = new THREE.Color();

    let seed = 1729;
    const rand = () => {
      seed = (seed * 16807) % 2147483647;
      return (seed - 1) / 2147483646;
    };

    for (let i = 0; i < particleCount; i++) {
      const rx = (rand() - 0.5) * 32;
      const spreadBias = Math.pow(rand(), 1.9) * (rand() > 0.5 ? 1 : -1);
      const ry = spreadBias * 2.15;
      const rz = (rand() - 0.5) * 4.2;

      pPositions[i * 3] = rx;
      pPositions[i * 3 + 1] = ry;
      pPositions[i * 3 + 2] = rz;

      const roll = rand();
      if (rx < -1.5 && roll < 0.7) {
        tmpColor.copy(cCyan).lerp(cBlue, rand() * 0.6);
        pScales[i] = 0.24 + rand() * 0.46;
      } else if (rx > 2.0 && roll < 0.68) {
        tmpColor.copy(cViolet).lerp(cCyan, rand() * 0.45);
        pScales[i] = 0.26 + rand() * 0.5;
      } else if (roll < 0.72) {
        tmpColor.copy(cCyan).lerp(cViolet, rand());
        pScales[i] = 0.24 + rand() * 0.42;
      } else {
        tmpColor.copy(cGold);
        pScales[i] = 0.36 + rand() * 0.66;
      }

      pColors[i * 3] = tmpColor.r;
      pColors[i * 3 + 1] = tmpColor.g;
      pColors[i * 3 + 2] = tmpColor.b;

      pPhases[i] = rand();
      pLanes[i] = rand();
    }

    const particleGeo = new THREE.BufferGeometry();
    particleGeo.setAttribute(
      'position',
      new THREE.BufferAttribute(pPositions, 3)
    );
    particleGeo.setAttribute('aScale', new THREE.BufferAttribute(pScales, 1));
    particleGeo.setAttribute('aPhase', new THREE.BufferAttribute(pPhases, 1));
    particleGeo.setAttribute('aLane', new THREE.BufferAttribute(pLanes, 1));
    particleGeo.setAttribute('aColor', new THREE.BufferAttribute(pColors, 3));
    geometriesToDispose.push(particleGeo);

    const particleMat = new THREE.ShaderMaterial({
      uniforms: {
        uTime: { value: 0 },
        uPixelRatio: { value: pixelRatio },
        uHarmonicBoost: { value: 0.25 },
      },
      vertexShader: PARTICLE_VERTEX_SHADER,
      fragmentShader: PARTICLE_FRAGMENT_SHADER,
      transparent: true,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    materialsToDispose.push(particleMat);

    const particles = new THREE.Points(particleGeo, particleMat);
    particles.frustumCulled = false;
    waveGroup.add(particles);

    if (!isSoftwareGl) {
      renderer.compile(scene, camera);
    }

    let targetPointerX = 0;
    let targetPointerY = 0;
    let currentHarmonicBoost = 0.25;

    const onPointerMove = (e: PointerEvent) => {
      targetPointerX = (e.clientX / window.innerWidth - 0.5) * 2;
      targetPointerY = (e.clientY / window.innerHeight - 0.5) * 2;
    };
    window.addEventListener('pointermove', onPointerMove, { passive: true });

    const onResize = () => {
      if (!mountEl) return;
      const w = mountEl.clientWidth || window.innerWidth;
      const h = mountEl.clientHeight || 240;
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h);
    };
    const resizeObserver = new ResizeObserver(onResize);
    resizeObserver.observe(mountEl);

    const clock = new THREE.Clock();
    let frameId = 0;
    let disposed = false;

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
        const state = gl.getSyncParameter(sync, gl.SYNC_STATUS);
        if (state === gl.UNSIGNALED) {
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
      const elapsed = clock.getElapsedTime() * motionSpeed;

      const targetBoost = 0.24 + harmonicModeRef.current * 0.26;
      currentHarmonicBoost = THREE.MathUtils.damp(
        currentHarmonicBoost,
        targetBoost,
        3.5,
        delta
      );

      mainRibbonMat.uniforms.uTime.value = elapsed;
      mainRibbonMat.uniforms.uHarmonicBoost.value = currentHarmonicBoost;

      depthRibbonMat.uniforms.uTime.value = elapsed * 0.9;
      depthRibbonMat.uniforms.uHarmonicBoost.value = currentHarmonicBoost;

      for (let i = 0; i < filamentMats.length; i++) {
        filamentMats[i].uniforms.uTime.value = elapsed;
        filamentMats[i].uniforms.uHarmonicBoost.value = currentHarmonicBoost;
      }

      particleMat.uniforms.uTime.value = elapsed;
      particleMat.uniforms.uHarmonicBoost.value = currentHarmonicBoost;

      // Subtle continuous breathing perspective + gentle pointer parallax
      const autoDriftX = Math.sin(elapsed * 0.35) * 0.22;
      const autoDriftY = Math.cos(elapsed * 0.42) * 0.08;
      camera.position.x = THREE.MathUtils.damp(
        camera.position.x,
        targetPointerX * 0.45 + autoDriftX,
        2.4,
        delta
      );
      camera.position.y = THREE.MathUtils.damp(
        camera.position.y,
        1.05 - targetPointerY * 0.2 + autoDriftY,
        2.4,
        delta
      );
      camera.lookAt(0, -0.04, 0);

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
      window.removeEventListener('pointermove', onPointerMove);
      resizeObserver.disconnect();

      for (const geo of geometriesToDispose) geo.dispose();
      for (const mat of materialsToDispose) mat.dispose();
      renderer.dispose();
      if (renderer.domElement.parentNode === mountEl) {
        mountEl.removeChild(renderer.domElement);
      }
    };
  }, []);

  return (
    <div
      ref={containerRef}
      aria-hidden="true"
      className="w-full h-full pointer-events-none select-none"
    />
  );
};
