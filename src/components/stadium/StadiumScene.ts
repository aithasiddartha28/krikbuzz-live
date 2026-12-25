import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import type { BallEvent } from '../../../shared/types';
import {
  createBatTexture,
  createCricketBallTexture,
  createLedBoardTexture,
  createOutfieldTexture,
  createPitchTexture,
  createSoftShadowTexture,
  createStadiumSeatingTexture,
} from './textures';
import {
  applyRoleRestPose,
  buildArticulatedPlayer,
  buildStadiumCrowd,
  type ArticulatedPlayer,
  type CrowdInstanceData,
} from './playerBuilder';

export type CameraPreset = 'aerial' | 'bowler' | 'batter' | 'orbit';
export type LightingPreset = 'night' | 'golden' | 'day';

interface StumpPiece {
  mesh: THREE.Mesh;
  basePos: THREE.Vector3;
  baseRot: THREE.Euler;
  vel: THREE.Vector3;
  angVel: THREE.Vector3;
}

interface BurstParticle {
  mesh: THREE.Mesh;
  vel: THREE.Vector3;
  life: number;
  maxLife: number;
}

interface BallFlight {
  active: boolean;
  elapsed: number;
  duration: number;
  curve: THREE.CatmullRomCurve3;
  outcome: 'six' | 'four' | 'wicket' | 'runs' | 'dot' | 'extra';
  batsmanRuns: number;
  stumpsTriggered: boolean;
  burstTriggered: boolean;
}

const CAMERA_PRESETS: Record<CameraPreset, { pos: THREE.Vector3; target: THREE.Vector3 }> = {
  aerial: {
    pos: new THREE.Vector3(23, 16.5, 29),
    target: new THREE.Vector3(0, 2.2, 0),
  },
  bowler: {
    pos: new THREE.Vector3(2.6, 4.0, -17.8),
    target: new THREE.Vector3(0.1, 2.0, 8.2),
  },
  batter: {
    pos: new THREE.Vector3(-3.2, 3.0, 4.5),
    target: new THREE.Vector3(0.45, 2.1, 9.0),
  },
  orbit: {
    pos: new THREE.Vector3(38, 17, 0),
    target: new THREE.Vector3(0, 2.2, 0),
  },
};

const LIGHTING_CONFIGS: Record<
  LightingPreset,
  {
    bg: number;
    fog: number;
    fogDensity: number;
    keyColor: number;
    keyIntensity: number;
    keyPos: THREE.Vector3;
    hemiSky: number;
    hemiGround: number;
    hemiIntensity: number;
    rimColor: number;
    rimIntensity: number;
    exposure: number;
    lampEmissive: number;
  }
> = {
  night: {
    bg: 0x07131a,
    fog: 0x07131a,
    fogDensity: 0.0052,
    keyColor: 0xfff0d4,
    keyIntensity: 2.35,
    keyPos: new THREE.Vector3(32, 46, 26),
    hemiSky: 0x3b6ea5,
    hemiGround: 0x0d2818,
    hemiIntensity: 1.05,
    rimColor: 0x62b6ff,
    rimIntensity: 1.35,
    exposure: 1.18,
    lampEmissive: 2.6,
  },
  golden: {
    bg: 0x2a2335,
    fog: 0x3d2e3d,
    fogDensity: 0.0046,
    keyColor: 0xffa857,
    keyIntensity: 2.8,
    keyPos: new THREE.Vector3(54, 18, 28),
    hemiSky: 0x896ca8,
    hemiGround: 0x26331e,
    hemiIntensity: 1.1,
    rimColor: 0xffc68a,
    rimIntensity: 1.2,
    exposure: 1.12,
    lampEmissive: 1.8,
  },
  day: {
    bg: 0x8ec5ea,
    fog: 0xb7d9ee,
    fogDensity: 0.0038,
    keyColor: 0xfff7e6,
    keyIntensity: 2.9,
    keyPos: new THREE.Vector3(38, 62, 30),
    hemiSky: 0xc2e7ff,
    hemiGround: 0x285430,
    hemiIntensity: 1.15,
    rimColor: 0xdff2ff,
    rimIntensity: 0.8,
    exposure: 1.02,
    lampEmissive: 0.25,
  },
};

// Reusable math temporaries outside animation loop (zero GC churn)
const _tmpVec = new THREE.Vector3();
const _tmpVec2 = new THREE.Vector3();
const _tmpDummy = new THREE.Object3D();
const _tmpColor = new THREE.Color();

function detectSoftwareWebGL(): boolean {
  const probe = document.createElement('canvas');
  const gl = probe.getContext('webgl2');
  if (!gl) return true;
  const ext = gl.getExtension('WEBGL_debug_renderer_info');
  const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
  const gpu = String(gl.getParameter(param));
  gl.getExtension('WEBGL_lose_context')?.loseContext();
  return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
}

export class StadiumSceneController {
  private container: HTMLElement;
  private renderer: THREE.WebGLRenderer;
  private scene: THREE.Scene;
  private camera: THREE.PerspectiveCamera;
  private controls: OrbitControls;
  private isSoftwareGl: boolean;
  private disposed = false;
  private frameId = 0;
  private clock = new THREE.Clock();

  private keyLight!: THREE.DirectionalLight;
  private hemiLight!: THREE.HemisphereLight;
  private rimLight!: THREE.DirectionalLight;
  private lampMaterial!: THREE.MeshStandardMaterial;
  private ledBoardMat!: THREE.MeshStandardMaterial;

  private heroBall!: THREE.Mesh;
  private ballShadow!: THREE.Mesh;
  private strikerStumps: StumpPiece[] = [];
  private strikerStumpsTimer = 0;
  private wagonArcs: THREE.Group;
  private burstParticles: BurstParticle[] = [];
  private burstGeo: THREE.SphereGeometry;

  private batterPlayer!: ArticulatedPlayer;
  private nonStrikerPlayer!: ArticulatedPlayer;
  private incomingBatterPlayer!: ArticulatedPlayer;
  private outgoingBatter: ArticulatedPlayer | null = null;
  private incomingBatter: ArticulatedPlayer | null = null;
  private bowlerPlayer!: ArticulatedPlayer;
  private keeperPlayer!: ArticulatedPlayer;
  private umpirePlayer!: ArticulatedPlayer;
  private fielders: ArticulatedPlayer[] = [];
  private crowdData!: CrowdInstanceData;
  private crowdExcitement = 0;
  private scenePhase: 'idle' | 'bowling' | 'wicket_celebration' | 'batter_walk' | 'over_change' = 'idle';
  private wicketCelebrationTimer = 0;
  private batterWalkTimer = 0;
  private overChangeTimer = 0;
  private pendingOverChange = false;
  private idleCooldown = 0;
  private pendingBallQueue: BallEvent[] = [];
  private chasingFielderIdx = -1;
  private supportFielderIdx = -1;
  private ballLandingTarget = new THREE.Vector3();
  private umpireSignal: 'none' | 'six' | 'four' | 'wicket' | 'wide' = 'none';
  private umpireSignalTimer = 0;
  private totalTime = 0;
  private matchTitle: string;
  private matchId: string;
  private battingTeam: string;

  // Ball return-to-keeper & carry state so the ball never sticks where hit
  private ballReturnPhase: 'none' | 'returning_to_keeper' | 'held_by_keeper' = 'none';
  private ballReturnStartPos = new THREE.Vector3();
  private ballReturnElapsed = 0;
  private ballReturnDuration = 1.15;
  private ballReturnPeakHeight = 2.6;
  private readonly pavilionOutTarget = new THREE.Vector3(-31.2, 0.04, 2.5);
  private readonly pavilionInStart = new THREE.Vector3(-31.2, 0.04, 5.9);

  // Running-between-wickets state for 1, 2, or 3 run deliveries
  private runningActive = false;
  private runsTotal = 0;
  private runLegIndex = 0;
  private runLegElapsed = 0;
  private readonly runLegDuration = 1.9;
  private runningStartedForFlight = false;
  private pendingRunsToStart = 0;
  private activeRunBatter: ArticulatedPlayer | null = null;
  private activeRunNonStriker: ArticulatedPlayer | null = null;
  private readonly strikerCreasePos = new THREE.Vector3(0.62, 0.04, 8.75);
  private readonly strikerCreaseYaw = Math.PI * 0.88;
  private readonly nonStrikerCreasePos = new THREE.Vector3(-1.1, 0.04, -8.5);
  private readonly nonStrikerCreaseYaw = 0.14;

  private activeFlight: BallFlight | null = null;
  private cameraPreset: CameraPreset = 'aerial';
  private desiredCamPos = CAMERA_PRESETS.aerial.pos.clone();
  private desiredCamTarget = CAMERA_PRESETS.aerial.target.clone();
  private transitioningCamera = false;
  private orbitAngle = 0;
  private cameraShake = 0;
  private lastPlayedBall: BallEvent | null = null;

  private disposableTextures: THREE.Texture[] = [];
  private disposableGeos: THREE.BufferGeometry[] = [];
  private disposableMats: THREE.Material[] = [];

  private resizeObserver: ResizeObserver;
  private onContextLostBound: (e: Event) => void;

  constructor(
    container: HTMLElement,
    onFallback?: () => void,
    matchTitle = '',
    matchId = 'demo',
    battingTeam = ''
  ) {
    this.container = container;
    this.matchTitle = matchTitle;
    this.matchId = matchId;
    this.battingTeam = battingTeam;
    this.isSoftwareGl = detectSoftwareWebGL();

    this.scene = new THREE.Scene();
    this.wagonArcs = new THREE.Group();
    this.scene.add(this.wagonArcs);
    this.burstGeo = new THREE.SphereGeometry(0.18, 6, 6);
    this.disposableGeos.push(this.burstGeo);

    const width = Math.max(300, container.clientWidth);
    const height = Math.max(240, container.clientHeight);

    this.camera = new THREE.PerspectiveCamera(44, width / height, 0.5, 420);
    this.camera.position.copy(CAMERA_PRESETS.aerial.pos);

    this.renderer = new THREE.WebGLRenderer({
      antialias: !this.isSoftwareGl,
      powerPreference: 'high-performance',
    });
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.renderer.toneMapping = THREE.ACESFilmicToneMapping;
    this.renderer.toneMappingExposure = LIGHTING_CONFIGS.night.exposure;
    this.renderer.setPixelRatio(this.isSoftwareGl ? 1 : Math.min(window.devicePixelRatio, 2));
    this.renderer.setSize(width, height);
    this.renderer.shadowMap.enabled = !this.isSoftwareGl;
    this.renderer.shadowMap.type = THREE.PCFSoftShadowMap;

    container.appendChild(this.renderer.domElement);

    this.onContextLostBound = (e: Event) => {
      e.preventDefault();
      if (onFallback) onFallback();
    };
    this.renderer.domElement.addEventListener('webglcontextlost', this.onContextLostBound);

    // Mandatory studio reflection environment map (RoomEnvironment)
    const pmremGenerator = new THREE.PMREMGenerator(this.renderer);
    const envTex = pmremGenerator.fromScene(new RoomEnvironment(), 0.04).texture;
    this.scene.environment = envTex;
    this.disposableTextures.push(envTex);
    pmremGenerator.dispose();

    // OrbitControls — smoothly cancel scripted camera transitions on manual drag
    this.controls = new OrbitControls(this.camera, this.renderer.domElement);
    this.controls.enableDamping = !this.isSoftwareGl;
    this.controls.dampingFactor = 0.06;
    this.controls.target.copy(CAMERA_PRESETS.aerial.target);
    this.controls.minDistance = 12;
    this.controls.maxDistance = 95;
    this.controls.maxPolarAngle = Math.PI * 0.475;
    this.controls.minPolarAngle = 0.18;
    this.controls.addEventListener('start', () => {
      this.transitioningCamera = false;
      if (this.cameraPreset === 'orbit') {
        this.cameraPreset = 'aerial';
      }
    });

    const maxAniso = this.renderer.capabilities.getMaxAnisotropy();
    this.setupLighting();
    this.buildEnvironmentAndGround(maxAniso);
    this.buildStadiumBowl(maxAniso);
    this.buildFloodlightPylons();
    this.buildWicketsAndCreatures(maxAniso);
    this.crowdData = buildStadiumCrowd(
      this.scene,
      maxAniso,
      this.disposableGeos,
      this.disposableMats,
      this.disposableTextures
    );
    this.buildHeroBall(maxAniso);
    this.applyLightingPreset('night');

    // Warm up shaders on GPU devices
    if (!this.isSoftwareGl) {
      this.renderer.compile(this.scene, this.camera);
    }

    // ResizeObserver for crisp responsive framing across mobile/desktop
    this.resizeObserver = new ResizeObserver(() => {
      if (this.disposed) return;
      const w = Math.max(240, this.container.clientWidth);
      const h = Math.max(200, this.container.clientHeight);
      this.camera.aspect = w / h;
      this.camera.updateProjectionMatrix();
      this.renderer.setSize(w, h);
    });
    this.resizeObserver.observe(this.container);

    this.clock.start();
    this.tick();
  }

  private setupLighting(): void {
    this.hemiLight = new THREE.HemisphereLight(0x3b6ea5, 0x0d2818, 1.05);
    this.scene.add(this.hemiLight);

    this.keyLight = new THREE.DirectionalLight(0xfff0d4, 2.35);
    this.keyLight.position.set(32, 46, 26);
    this.keyLight.castShadow = !this.isSoftwareGl;
    this.keyLight.shadow.mapSize.set(1024, 1024);
    this.keyLight.shadow.camera.near = 10;
    this.keyLight.shadow.camera.far = 140;
    const d = 44;
    this.keyLight.shadow.camera.left = -d;
    this.keyLight.shadow.camera.right = d;
    this.keyLight.shadow.camera.top = d;
    this.keyLight.shadow.camera.bottom = -d;
    this.keyLight.shadow.bias = -0.0005;
    this.keyLight.shadow.normalBias = 0.03;
    this.scene.add(this.keyLight);

    this.rimLight = new THREE.DirectionalLight(0x62b6ff, 1.35);
    this.rimLight.position.set(-40, 28, -32);
    this.scene.add(this.rimLight);
  }

  private buildEnvironmentAndGround(maxAniso: number): void {
    // Extended outdoor terrain so stadium never floats in a rectangular box void
    const terrainGeo = new THREE.CircleGeometry(210, 48);
    terrainGeo.rotateX(-Math.PI / 2);
    const terrainMat = new THREE.MeshStandardMaterial({
      color: 0x0b1f18,
      roughness: 0.96,
      metalness: 0.0,
    });
    const terrain = new THREE.Mesh(terrainGeo, terrainMat);
    terrain.position.y = -0.15;
    terrain.receiveShadow = true;
    this.scene.add(terrain);
    this.disposableGeos.push(terrainGeo);
    this.disposableMats.push(terrainMat);

    // Main oval cricket outfield
    const outfieldTex = createOutfieldTexture(maxAniso);
    const outfieldGeo = new THREE.CircleGeometry(34, 64);
    outfieldGeo.rotateX(-Math.PI / 2);
    const outfieldMat = new THREE.MeshStandardMaterial({
      map: outfieldTex,
      roughness: 0.88,
      metalness: 0.02,
    });
    const outfield = new THREE.Mesh(outfieldGeo, outfieldMat);
    outfield.scale.set(1.0, 1.0, 1.12);
    outfield.receiveShadow = true;
    this.scene.add(outfield);
    this.disposableTextures.push(outfieldTex);
    this.disposableGeos.push(outfieldGeo);
    this.disposableMats.push(outfieldMat);

    // Boundary rope torus seated flush on ground
    const ropeGeo = new THREE.TorusGeometry(29.4, 0.24, 10, 96);
    ropeGeo.rotateX(Math.PI / 2);
    const ropeMat = new THREE.MeshStandardMaterial({
      color: 0xf4f7f5,
      roughness: 0.48,
      metalness: 0.05,
    });
    const rope = new THREE.Mesh(ropeGeo, ropeMat);
    rope.scale.set(1.0, 1.0, 1.12);
    rope.position.y = 0.14;
    this.scene.add(rope);
    this.disposableGeos.push(ropeGeo);
    this.disposableMats.push(ropeMat);

    // 22-yard cricket pitch strip raised by 0.04 with polygonOffset (zero Z-fighting)
    const pitchTex = createPitchTexture(maxAniso);
    const pitchGeo = new THREE.BoxGeometry(3.2, 0.06, 22.8);
    const pitchMat = new THREE.MeshStandardMaterial({
      map: pitchTex,
      roughness: 0.82,
      metalness: 0.0,
      polygonOffset: true,
      polygonOffsetFactor: -1,
      polygonOffsetUnits: -1,
    });
    const pitch = new THREE.Mesh(pitchGeo, pitchMat);
    pitch.position.y = 0.03;
    pitch.receiveShadow = true;
    this.scene.add(pitch);
    this.disposableTextures.push(pitchTex);
    this.disposableGeos.push(pitchGeo);
    this.disposableMats.push(pitchMat);

    // Outer perimeter tree ring (InstancedMesh with scale + color variance)
    const treeCount = 38;
    const trunkGeo = new THREE.CylinderGeometry(0.35, 0.55, 3.2, 7);
    const trunkMat = new THREE.MeshStandardMaterial({ color: 0x453224, roughness: 0.92 });
    const canopyGeo = new THREE.DodecahedronGeometry(2.6, 1);
    const canopyMat = new THREE.MeshStandardMaterial({ color: 0x1a5e35, roughness: 0.82 });
    const trunks = new THREE.InstancedMesh(trunkGeo, trunkMat, treeCount);
    const canopies = new THREE.InstancedMesh(canopyGeo, canopyMat, treeCount);

    for (let i = 0; i < treeCount; i++) {
      const angle = (i / treeCount) * Math.PI * 2 + (i % 2) * 0.08;
      const dist = 50 + (i % 4) * 5.2;
      const x = Math.cos(angle) * dist;
      const z = Math.sin(angle) * dist * 1.1;
      const s = 0.85 + ((i * 37) % 100) / 300;

      _tmpDummy.position.set(x, 1.5 * s, z);
      _tmpDummy.scale.set(s, s, s);
      _tmpDummy.rotation.set(0, angle, 0);
      _tmpDummy.updateMatrix();
      trunks.setMatrixAt(i, _tmpDummy.matrix);

      _tmpDummy.position.set(x, 4.1 * s, z);
      _tmpDummy.scale.set(s * (0.95 + (i % 3) * 0.1), s * 1.1, s * 0.95);
      _tmpDummy.updateMatrix();
      canopies.setMatrixAt(i, _tmpDummy.matrix);

      _tmpColor.setHSL(0.36 + ((i % 5) - 2) * 0.012, 0.45, 0.22 + (i % 3) * 0.04);
      canopies.setColorAt(i, _tmpColor);
    }
    trunks.instanceMatrix.needsUpdate = true;
    canopies.instanceMatrix.needsUpdate = true;
    if (canopies.instanceColor) canopies.instanceColor.needsUpdate = true;
    trunks.computeBoundingSphere();
    canopies.computeBoundingSphere();
    this.scene.add(trunks, canopies);
    this.disposableGeos.push(trunkGeo, canopyGeo);
    this.disposableMats.push(trunkMat, canopyMat);
  }

  private buildStadiumBowl(maxAniso: number): void {
    const bowlGroup = new THREE.Group();
    bowlGroup.scale.set(1.0, 1.0, 1.12);

    // 1. LED Perimeter Digital Ribbon Board
    const ledTex = createLedBoardTexture(maxAniso);
    const ledGeo = new THREE.CylinderGeometry(33.2, 33.2, 1.4, 72, 1, true);
    this.ledBoardMat = new THREE.MeshStandardMaterial({
      map: ledTex,
      emissiveMap: ledTex,
      emissive: new THREE.Color(0xffffff),
      emissiveIntensity: 0.72,
      roughness: 0.35,
      metalness: 0.2,
      side: THREE.BackSide,
    });
    const ledWall = new THREE.Mesh(ledGeo, this.ledBoardMat);
    ledWall.position.y = 0.7;
    bowlGroup.add(ledWall);
    this.disposableTextures.push(ledTex);
    this.disposableGeos.push(ledGeo);
    this.disposableMats.push(this.ledBoardMat);

    // 2. Lower Seating Tier
    const seatingTex = createStadiumSeatingTexture(maxAniso);
    const lowerGeo = new THREE.CylinderGeometry(39.5, 33.3, 6.2, 64, 1, true);
    const seatingMat = new THREE.MeshStandardMaterial({
      map: seatingTex,
      roughness: 0.85,
      metalness: 0.05,
      side: THREE.DoubleSide,
    });
    const lowerTier = new THREE.Mesh(lowerGeo, seatingMat);
    lowerTier.position.y = 3.8;
    lowerTier.receiveShadow = true;
    bowlGroup.add(lowerTier);
    this.disposableTextures.push(seatingTex);
    this.disposableGeos.push(lowerGeo);
    this.disposableMats.push(seatingMat);

    // 3. Concourse Fascia / Skybox Glass Ribbon
    const fasciaGeo = new THREE.CylinderGeometry(40.2, 39.6, 1.5, 64, 1, true);
    const fasciaMat = new THREE.MeshPhysicalMaterial({
      color: 0x0f2c3a,
      emissive: 0x164e63,
      emissiveIntensity: 0.32,
      roughness: 0.14,
      metalness: 0.82,
      clearcoat: 0.9,
      side: THREE.DoubleSide,
    });
    const fascia = new THREE.Mesh(fasciaGeo, fasciaMat);
    fascia.position.y = 7.45;
    bowlGroup.add(fascia);
    this.disposableGeos.push(fasciaGeo);
    this.disposableMats.push(fasciaMat);

    // 4. Upper Grandstand Seating Tier
    const upperGeo = new THREE.CylinderGeometry(44.2, 40.2, 5.4, 64, 1, true);
    const upperTier = new THREE.Mesh(upperGeo, seatingMat);
    upperTier.position.y = 10.6;
    bowlGroup.add(upperTier);
    this.disposableGeos.push(upperGeo);

    // 5. Outer Architectural Shell Wall (grounded solid exterior)
    const outerShellGeo = new THREE.CylinderGeometry(45.2, 44.6, 14.2, 64, 1, true);
    const outerShellMat = new THREE.MeshStandardMaterial({
      color: 0x1e2c33,
      roughness: 0.65,
      metalness: 0.35,
      side: THREE.FrontSide,
    });
    const outerShell = new THREE.Mesh(outerShellGeo, outerShellMat);
    outerShell.position.y = 6.9;
    bowlGroup.add(outerShell);
    this.disposableGeos.push(outerShellGeo);
    this.disposableMats.push(outerShellMat);

    // 6. Sculpted Cantilever Roof Ring (inner lip + top canopy)
    const roofGeo = new THREE.RingGeometry(33.2, 45.8, 64, 1);
    roofGeo.rotateX(-Math.PI / 2);
    const roofMat = new THREE.MeshStandardMaterial({
      color: 0xe6ece9,
      roughness: 0.36,
      metalness: 0.62,
      side: THREE.DoubleSide,
    });
    const roof = new THREE.Mesh(roofGeo, roofMat);
    roof.position.y = 14.0;
    bowlGroup.add(roof);
    this.disposableGeos.push(roofGeo);
    this.disposableMats.push(roofMat);

    // 7. Inner Steel Roof Rim Accent
    const rimGeo = new THREE.TorusGeometry(33.2, 0.34, 10, 80);
    rimGeo.rotateX(Math.PI / 2);
    const rimMat = new THREE.MeshStandardMaterial({
      color: 0x334146,
      roughness: 0.28,
      metalness: 0.85,
    });
    const innerRim = new THREE.Mesh(rimGeo, rimMat);
    innerRim.position.y = 13.9;
    bowlGroup.add(innerRim);
    this.disposableGeos.push(rimGeo);
    this.disposableMats.push(rimMat);

    // 8. Radial Steel Roof Trusses (InstancedMesh)
    const trussCount = 24;
    const trussGeo = new THREE.BoxGeometry(0.45, 0.5, 12.6);
    const trusses = new THREE.InstancedMesh(trussGeo, rimMat, trussCount);
    for (let i = 0; i < trussCount; i++) {
      const a = (i / trussCount) * Math.PI * 2;
      _tmpDummy.position.set(Math.sin(a) * 39.5, 13.7, Math.cos(a) * 39.5);
      _tmpDummy.rotation.set(0, a, 0);
      _tmpDummy.scale.set(1, 1, 1);
      _tmpDummy.updateMatrix();
      trusses.setMatrixAt(i, _tmpDummy.matrix);
    }
    trusses.instanceMatrix.needsUpdate = true;
    trusses.computeBoundingSphere();
    bowlGroup.add(trusses);
    this.disposableGeos.push(trussGeo);

    // 9. Twin Giant Sightscreens / Scoreboard Pylons behind each bowler's end
    const boardGroupMat = new THREE.MeshStandardMaterial({
      color: 0x101c20,
      roughness: 0.4,
      metalness: 0.72,
    });
    const screenGlowMat = new THREE.MeshStandardMaterial({
      color: 0x0e7c47,
      emissive: 0x0e7c47,
      emissiveIntensity: 0.85,
      roughness: 0.25,
    });
    const boardGeo = new THREE.BoxGeometry(10.5, 4.4, 0.7);
    const screenGeo = new THREE.BoxGeometry(9.6, 3.6, 0.14);

    [-36.5, 36.5].forEach((zPos) => {
      const sb = new THREE.Group();
      const frame = new THREE.Mesh(boardGeo, boardGroupMat);
      const glow = new THREE.Mesh(screenGeo, screenGlowMat);
      glow.position.z = zPos < 0 ? 0.36 : -0.36;
      sb.add(frame, glow);
      sb.position.set(0, 16.5, zPos);
      bowlGroup.add(sb);
    });
    this.disposableGeos.push(boardGeo, screenGeo);
    this.disposableMats.push(boardGroupMat, screenGlowMat);

    // 10. Players' Pavilion Entry/Exit Tunnel Arch (clearly visible on the far side across outfield)
    const tunnelFrameMat = new THREE.MeshStandardMaterial({
      color: 0x0f1f27,
      roughness: 0.42,
      metalness: 0.72,
    });
    const tunnelVoidMat = new THREE.MeshBasicMaterial({ color: 0x02070a });
    const tunnelAccentMat = new THREE.MeshStandardMaterial({
      color: 0x10b981,
      emissive: 0x10b981,
      emissiveIntensity: 0.75,
      roughness: 0.3,
    });
    const pillarGeo = new THREE.BoxGeometry(0.75, 4.1, 0.9);
    const headerGeo = new THREE.BoxGeometry(6.8, 0.85, 1.0);
    const trimGeo = new THREE.BoxGeometry(6.4, 0.16, 0.18);
    const backVoidGeo = new THREE.PlaneGeometry(5.3, 3.6);

    const tunnel = new THREE.Group();
    const leftPillar = new THREE.Mesh(pillarGeo, tunnelFrameMat);
    leftPillar.position.set(-3.0, 2.05, 0);
    const rightPillar = new THREE.Mesh(pillarGeo, tunnelFrameMat);
    rightPillar.position.set(3.0, 2.05, 0);
    const header = new THREE.Mesh(headerGeo, tunnelFrameMat);
    header.position.set(0, 4.1, 0);
    const trim = new THREE.Mesh(trimGeo, tunnelAccentMat);
    trim.position.set(0, 3.72, 0.52);
    const backVoid = new THREE.Mesh(backVoidGeo, tunnelVoidMat);
    backVoid.position.set(0, 1.85, -0.18);
    tunnel.add(leftPillar, rightPillar, header, trim, backVoid);
    tunnel.position.set(-32.2, 0, 3.8);
    tunnel.rotation.y = Math.PI * 0.5;
    bowlGroup.add(tunnel);

    this.disposableGeos.push(pillarGeo, headerGeo, trimGeo, backVoidGeo);
    this.disposableMats.push(tunnelFrameMat, tunnelVoidMat, tunnelAccentMat);

    this.scene.add(bowlGroup);
  }

  private buildFloodlightPylons(): void {
    const steelMat = new THREE.MeshStandardMaterial({
      color: 0x9aa6ab,
      roughness: 0.32,
      metalness: 0.82,
    });
    const headFrameMat = new THREE.MeshStandardMaterial({
      color: 0x1f2d33,
      roughness: 0.42,
      metalness: 0.75,
    });
    this.lampMaterial = new THREE.MeshStandardMaterial({
      color: 0xfff8e6,
      emissive: 0xfff0cc,
      emissiveIntensity: 2.6,
      roughness: 0.12,
      metalness: 0.1,
    });

    const mastGeo = new THREE.CylinderGeometry(0.42, 0.82, 26, 8);
    const headGeo = new THREE.BoxGeometry(5.6, 3.6, 0.9);
    const lampGeo = new THREE.BoxGeometry(0.85, 0.55, 0.15);

    const angles = [Math.PI * 0.24, Math.PI * 0.76, Math.PI * 1.24, Math.PI * 1.76];
    angles.forEach((angle) => {
      const tower = new THREE.Group();
      const tx = Math.cos(angle) * 43.2;
      const tz = Math.sin(angle) * 43.2 * 1.12;
      tower.position.set(tx, 0, tz);
      tower.lookAt(0, 4, 0);

      const mast = new THREE.Mesh(mastGeo, steelMat);
      mast.position.y = 13;
      tower.add(mast);

      const head = new THREE.Mesh(headGeo, headFrameMat);
      head.position.set(0, 26.2, 0.4);
      head.rotation.x = 0.28;
      tower.add(head);

      // Array of individual stadium LED lamp bulbs
      const lamps = new THREE.InstancedMesh(lampGeo, this.lampMaterial, 12);
      let idx = 0;
      for (let r = 0; r < 3; r++) {
        for (let c = 0; c < 4; c++) {
          _tmpDummy.position.set((c - 1.5) * 1.18, 25.35 + r * 0.86, 0.92);
          _tmpDummy.rotation.set(0.28, 0, 0);
          _tmpDummy.scale.set(1, 1, 1);
          _tmpDummy.updateMatrix();
          lamps.setMatrixAt(idx++, _tmpDummy.matrix);
        }
      }
      lamps.instanceMatrix.needsUpdate = true;
      lamps.computeBoundingSphere();
      tower.add(lamps);

      this.scene.add(tower);
    });

    this.disposableGeos.push(mastGeo, headGeo, lampGeo);
    this.disposableMats.push(steelMat, headFrameMat, this.lampMaterial);
  }

  private buildWicketsAndCreatures(maxAniso: number): void {
    const stumpWoodMat = new THREE.MeshStandardMaterial({
      color: 0xe6d2a4,
      roughness: 0.42,
      metalness: 0.08,
    });
    const bailMat = new THREE.MeshStandardMaterial({
      color: 0xfef3c7,
      emissive: 0xd97706,
      emissiveIntensity: 0.22,
      roughness: 0.35,
    });

    const stumpGeo = new THREE.CylinderGeometry(0.055, 0.06, 1.38, 8);
    const bailGeo = new THREE.CylinderGeometry(0.032, 0.032, 0.34, 6);
    bailGeo.rotateZ(Math.PI / 2);

    const buildSet = (zPos: number, trackPhysics: boolean) => {
      const grp = new THREE.Group();
      [-0.36, 0, 0.36].forEach((xOff) => {
        const stump = new THREE.Mesh(stumpGeo, stumpWoodMat);
        stump.position.set(xOff, 0.72, zPos);
        stump.castShadow = !this.isSoftwareGl;
        grp.add(stump);
        if (trackPhysics) {
          this.strikerStumps.push({
            mesh: stump,
            basePos: stump.position.clone(),
            baseRot: stump.rotation.clone(),
            vel: new THREE.Vector3(),
            angVel: new THREE.Vector3(),
          });
        }
      });

      [-0.18, 0.18].forEach((xOff) => {
        const bail = new THREE.Mesh(bailGeo, bailMat);
        bail.position.set(xOff, 1.43, zPos);
        grp.add(bail);
        if (trackPhysics) {
          this.strikerStumps.push({
            mesh: bail,
            basePos: bail.position.clone(),
            baseRot: bail.rotation.clone(),
            vel: new THREE.Vector3(),
            angVel: new THREE.Vector3(),
          });
        }
      });
      this.scene.add(grp);
    };

    buildSet(-10.1, false); // Bowler end
    buildSet(10.1, true); // Striker end (animates on wickets!)

    // Determine authentic jersey kits strictly from matchId/matchTitle & active battingTeam
    const isIpl =
      this.matchId === 'mumbai-chennai' || /mumbai|chennai/i.test(this.matchTitle);
    const battingIsTeam2 = isIpl
      ? /chennai/i.test(this.battingTeam)
      : /australia/i.test(this.battingTeam);

    const indiaKit = { jersey: '#1d4ed8', accent: '#fb923c', trousers: 0x1e3a8a, helmet: 0x1e40af };
    const australiaKit = { jersey: '#0f766e', accent: '#fbbf24', trousers: 0x115e59, helmet: 0x0f766e };
    const mumbaiKit = { jersey: '#1e40af', accent: '#f59e0b', trousers: 0x172554, helmet: 0x1d4ed8 };
    const chennaiKit = { jersey: '#facc15', accent: '#1d4ed8', trousers: 0xca8a04, helmet: 0x1d4ed8 };

    const battingKit = isIpl
      ? battingIsTeam2
        ? chennaiKit
        : mumbaiKit
      : battingIsTeam2
        ? australiaKit
        : indiaKit;
    const bowlingKit = isIpl
      ? battingIsTeam2
        ? mumbaiKit
        : chennaiKit
      : battingIsTeam2
        ? indiaKit
        : australiaKit;

    const sharedShadowTex = createSoftShadowTexture();
    const sharedBatTex = createBatTexture(maxAniso);
    this.disposableTextures.push(sharedShadowTex, sharedBatTex);

    const commonOpts = {
      castShadow: !this.isSoftwareGl,
      maxAniso,
      sharedShadowTex,
      sharedBatTex,
      disposableGeos: this.disposableGeos,
      disposableMats: this.disposableMats,
      disposableTextures: this.disposableTextures,
    };

    // 1. Striker (batting at popping crease facing bowler)
    this.batterPlayer = buildArticulatedPlayer({
      ...commonOpts,
      role: 'batter',
      jerseyColor: battingKit.jersey,
      accentColor: battingKit.accent,
      trouserColor: battingKit.trousers,
      helmetColor: battingKit.helmet,
      skinColor: '#c68a5e',
      hairColor: 0x1c1410,
      hasStubble: true,
      squadNumber: '45',
      position: [0.62, 0.04, 8.75],
      yaw: Math.PI * 0.88,
      scale: 1.08,
    });
    applyRoleRestPose(this.batterPlayer, 'batter');
    this.scene.add(this.batterPlayer.root);

    // 2. Non-Striker (backing up beside bowler end)
    this.nonStrikerPlayer = buildArticulatedPlayer({
      ...commonOpts,
      role: 'nonStriker',
      jerseyColor: battingKit.jersey,
      accentColor: battingKit.accent,
      trouserColor: battingKit.trousers,
      helmetColor: battingKit.helmet,
      skinColor: '#b97e52',
      hairColor: 0x221712,
      hasStubble: true,
      squadNumber: '18',
      position: [-1.1, 0.04, -8.5],
      yaw: 0.14,
      scale: 1.06,
    });
    applyRoleRestPose(this.nonStrikerPlayer, 'nonStriker');
    this.scene.add(this.nonStrikerPlayer.root);

    // 2b. Pre-built incoming replacement batter parked inside the pavilion tunnel until a wicket falls
    this.incomingBatterPlayer = buildArticulatedPlayer({
      ...commonOpts,
      role: 'batter',
      jerseyColor: battingKit.jersey,
      accentColor: battingKit.accent,
      trouserColor: battingKit.trousers,
      helmetColor: battingKit.helmet,
      skinColor: '#c9936a',
      hairColor: 0x1e1612,
      hasStubble: false,
      squadNumber: '33',
      position: [this.pavilionInStart.x, this.pavilionInStart.y, this.pavilionInStart.z],
      yaw: Math.PI * 0.5,
      scale: 1.07,
    });
    applyRoleRestPose(this.incomingBatterPlayer, 'batter');
    this.incomingBatterPlayer.root.visible = false;
    this.scene.add(this.incomingBatterPlayer.root);

    // 3. Bowler (dynamic athlete near bowling crease)
    this.bowlerPlayer = buildArticulatedPlayer({
      ...commonOpts,
      role: 'bowler',
      jerseyColor: bowlingKit.jersey,
      accentColor: bowlingKit.accent,
      trouserColor: bowlingKit.trousers,
      helmetColor: bowlingKit.helmet,
      skinColor: '#d9a47c',
      hairColor: 0x3b271a,
      hasStubble: false,
      squadNumber: '56',
      position: [-0.82, 0.04, -12.6],
      yaw: 0.08,
      scale: 1.1,
    });
    applyRoleRestPose(this.bowlerPlayer, 'bowler');
    this.scene.add(this.bowlerPlayer.root);

    // 4. Wicketkeeper crouched behind striker stumps
    this.keeperPlayer = buildArticulatedPlayer({
      ...commonOpts,
      role: 'keeper',
      jerseyColor: bowlingKit.jersey,
      accentColor: bowlingKit.accent,
      trouserColor: bowlingKit.trousers,
      helmetColor: bowlingKit.helmet,
      skinColor: '#c99066',
      hairColor: 0x1a1310,
      hasStubble: true,
      squadNumber: '7',
      position: [0.08, 0.04, 12.8],
      yaw: Math.PI,
      scale: 1.06,
    });
    applyRoleRestPose(this.keeperPlayer, 'keeper');
    this.scene.add(this.keeperPlayer.root);

    // 5. Standing Umpire behind bowler's end
    this.umpirePlayer = buildArticulatedPlayer({
      ...commonOpts,
      role: 'umpire',
      jerseyColor: '#f8fafc',
      accentColor: '#1e293b',
      trouserColor: 0x1e293b,
      helmetColor: 0xf8fafc,
      skinColor: '#be845a',
      hairColor: 0x3d3a36,
      squadNumber: '',
      position: [0.35, 0.04, -13.9],
      yaw: 0,
      scale: 1.08,
    });
    applyRoleRestPose(this.umpirePlayer, 'umpire');
    this.scene.add(this.umpirePlayer.root);

    // 6. Nine realistic fielders in authentic cricket fielding positions around the oval
    const fielderPositions: Array<{ pos: [number, number, number]; num: string; skin: string }> = [
      { pos: [-3.8, 0.02, 13.0], num: '12', skin: '#cf966b' }, // First Slip
      { pos: [-11.5, 0.02, 6.2], num: '31', skin: '#c08256' }, // Point
      { pos: [-12.2, 0.02, -4.5], num: '19', skin: '#d8a57e' }, // Cover
      { pos: [-6.8, 0.02, -16.8], num: '23', skin: '#b3764b' }, // Mid-Off
      { pos: [7.6, 0.02, -16.2], num: '8', skin: '#cfa078' }, // Mid-On
      { pos: [12.8, 0.02, -2.5], num: '63', skin: '#a86f47' }, // Mid-Wicket
      { pos: [11.6, 0.02, 8.8], num: '99', skin: '#d39a70' }, // Square Leg
      { pos: [16.5, 0.02, 19.5], num: '41', skin: '#be845a' }, // Deep Fine Leg
      { pos: [18.5, 0.02, -19.0], num: '15', skin: '#8d5832' }, // Long-On
    ];

    this.fielders = fielderPositions.map((fp, idx) => {
      const yaw = Math.atan2(0 - fp.pos[0], 8.75 - fp.pos[2]); // face the striker!
      const fielder = buildArticulatedPlayer({
        ...commonOpts,
        role: 'fielder',
        jerseyColor: bowlingKit.jersey,
        accentColor: bowlingKit.accent,
        trouserColor: bowlingKit.trousers,
        helmetColor: bowlingKit.helmet,
        skinColor: fp.skin,
        hairColor: idx % 2 === 0 ? 0x1c1410 : 0x3b271a,
        hasStubble: idx % 3 === 0,
        squadNumber: fp.num,
        position: fp.pos,
        yaw,
        scale: 1.04,
      });
      applyRoleRestPose(fielder, 'fielder');
      this.scene.add(fielder.root);
      return fielder;
    });

    this.disposableGeos.push(stumpGeo, bailGeo);
    this.disposableMats.push(stumpWoodMat, bailMat);
  }

  private buildHeroBall(maxAniso: number): void {
    const ballTex = createCricketBallTexture(maxAniso);
    const ballGeo = new THREE.SphereGeometry(0.16, 24, 24);
    const ballMat = new THREE.MeshPhysicalMaterial({
      map: ballTex,
      roughness: 0.24,
      metalness: 0.1,
      clearcoat: 0.9,
      clearcoatRoughness: 0.18,
    });
    this.heroBall = new THREE.Mesh(ballGeo, ballMat);
    this.heroBall.position.set(-0.3, 1.8, -10.5);
    this.heroBall.castShadow = !this.isSoftwareGl;

    // Subtle emissive rim halo so the live cricket ball stays legible across the bowl
    const haloGeo = new THREE.SphereGeometry(0.26, 16, 16);
    const haloMat = new THREE.MeshBasicMaterial({
      color: 0xffffff,
      transparent: true,
      opacity: 0.22,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    const halo = new THREE.Mesh(haloGeo, haloMat);
    this.heroBall.add(halo);
    this.scene.add(this.heroBall);

    const shadowTex = createSoftShadowTexture();
    const shadowGeo = new THREE.PlaneGeometry(0.56, 0.56);
    shadowGeo.rotateX(-Math.PI / 2);
    const shadowMat = new THREE.MeshBasicMaterial({
      map: shadowTex,
      transparent: true,
      depthWrite: false,
      opacity: 0.55,
    });
    this.ballShadow = new THREE.Mesh(shadowGeo, shadowMat);
    this.ballShadow.position.set(-0.3, 0.08, -10.5);
    this.scene.add(this.ballShadow);

    this.disposableTextures.push(ballTex, shadowTex);
    this.disposableGeos.push(ballGeo, haloGeo, shadowGeo);
    this.disposableMats.push(ballMat, haloMat, shadowMat);
  }

  public setCameraPreset(preset: CameraPreset): void {
    this.cameraPreset = preset;
    if (preset === 'orbit') {
      this.transitioningCamera = false;
      this.orbitAngle = Math.atan2(this.camera.position.x, this.camera.position.z);
      return;
    }
    const cfg = CAMERA_PRESETS[preset];
    this.desiredCamPos.copy(cfg.pos);
    this.desiredCamTarget.copy(cfg.target);
    this.transitioningCamera = true;
  }

  public applyLightingPreset(preset: LightingPreset): void {
    const cfg = LIGHTING_CONFIGS[preset];
    this.scene.background = new THREE.Color(cfg.bg);
    this.scene.fog = new THREE.FogExp2(cfg.fog, cfg.fogDensity);
    this.keyLight.color.setHex(cfg.keyColor);
    this.keyLight.intensity = cfg.keyIntensity;
    this.keyLight.position.copy(cfg.keyPos);
    this.hemiLight.color.setHex(cfg.hemiSky);
    this.hemiLight.groundColor.setHex(cfg.hemiGround);
    this.hemiLight.intensity = cfg.hemiIntensity;
    this.rimLight.color.setHex(cfg.rimColor);
    this.rimLight.intensity = cfg.rimIntensity;
    this.renderer.toneMappingExposure = cfg.exposure;
    if (this.lampMaterial) {
      this.lampMaterial.emissiveIntensity = cfg.lampEmissive;
    }
  }

  public clearWagonArcs(): void {
    while (this.wagonArcs.children.length > 0) {
      const child = this.wagonArcs.children[0] as THREE.Mesh;
      this.wagonArcs.remove(child);
      child.geometry.dispose();
      (child.material as THREE.Material).dispose();
    }
  }

  public setLastPlayedBall(ball: BallEvent | null): void {
    this.lastPlayedBall = ball;
  }

  public replayLastBall(): void {
    if (this.lastPlayedBall) {
      this.wicketCelebrationTimer = 0;
      this.batterWalkTimer = 0;
      if (this.outgoingBatter || this.incomingBatter) {
        if (this.incomingBatter) {
          this.incomingBatter.root.visible = false;
          this.incomingBatter.root.position.copy(this.pavilionInStart);
        }
        if (this.outgoingBatter) {
          this.outgoingBatter.root.visible = true;
          this.outgoingBatter.root.position.copy(this.strikerCreasePos);
          this.outgoingBatter.root.rotation.y = this.strikerCreaseYaw;
          this.batterPlayer = this.outgoingBatter;
        }
        this.outgoingBatter = null;
        this.incomingBatter = null;
      }
      this.overChangeTimer = 0;
      this.runningActive = false;
      this.ballReturnPhase = 'none';
      this.scenePhase = 'idle';
      this.launchBallVisual(this.lastPlayedBall);
    }
  }

  public triggerBallVisual(ball: BallEvent, isReplay = false): void {
    if (!isReplay) {
      this.lastPlayedBall = ball;
    }

    // Never bowl during a wicket celebration, batter walk-out/in, end-of-over swap, active delivery, or batters running!
    if (
      !isReplay &&
      (this.scenePhase === 'wicket_celebration' ||
        this.scenePhase === 'batter_walk' ||
        this.scenePhase === 'over_change' ||
        this.runningActive ||
        (this.activeFlight && this.activeFlight.active))
    ) {
      this.pendingBallQueue.push(ball);
      if (this.pendingBallQueue.length > 4) {
        // Drop oldest routine delivery while keeping wickets/end-of-over milestones
        const dropIdx = this.pendingBallQueue.findIndex(
          (b) => !b.isWicket && !(b.legalBall && b.ballInOver === 6)
        );
        this.pendingBallQueue.splice(dropIdx >= 0 ? dropIdx : 0, 1);
      }
      return;
    }

    this.launchBallVisual(ball);
  }

  private launchBallVisual(ball: BallEvent): void {
    this.scenePhase = 'bowling';
    this.ballReturnPhase = 'none';
    this.heroBall.visible = true;
    this.ballShadow.visible = true;
    this.pendingOverChange = ball.legalBall && ball.ballInOver === 6;

    // Determine deterministic shot direction from seq so replays look identical
    const angleSeed = ((ball.seq * 137.508) % 360) * (Math.PI / 180);
    const dirX = Math.sin(angleSeed);
    const dirZ = Math.cos(angleSeed);

    let outcome: BallFlight['outcome'] = 'runs';
    let duration = 2.85;

    const p0 = new THREE.Vector3(-0.45, 2.05, -10.4); // Bowler release
    const bounceX = ball.extraType === 'wide' ? 1.15 : ((ball.seq % 5) - 2) * 0.14;
    const bounceZ = 2.5 + (ball.seq % 4) * 1.1;
    const pBounce = new THREE.Vector3(bounceX, 0.24, bounceZ);
    const pBat = new THREE.Vector3(ball.extraType === 'wide' ? 1.55 : 0.12, 0.85, 8.9);

    let points: THREE.Vector3[];

    if (ball.isWicket) {
      outcome = 'wicket';
      duration = 1.85;
      points = [
        p0,
        pBounce,
        new THREE.Vector3(0.05, 0.92, 10.05),
        new THREE.Vector3(0.35, 1.55, 12.8),
      ];
    } else if (ball.batsmanRuns === 6) {
      outcome = 'six';
      duration = 3.45;
      const dist = 35.5;
      const tx = dirX * dist;
      const tz = dirZ * dist * 1.05;
      points = [
        p0,
        pBounce,
        pBat,
        new THREE.Vector3(tx * 0.42, 14.5, 8.9 + (tz - 8.9) * 0.42),
        new THREE.Vector3(tx * 0.78, 12.2, 8.9 + (tz - 8.9) * 0.78),
        new THREE.Vector3(tx, 6.2, tz),
      ];
    } else if (ball.batsmanRuns === 4) {
      outcome = 'four';
      duration = 3.05;
      const dist = 29.2;
      const tx = dirX * dist;
      const tz = dirZ * dist * 1.08;
      points = [
        p0,
        pBounce,
        pBat,
        new THREE.Vector3(tx * 0.4, 1.15, 8.9 + (tz - 8.9) * 0.4),
        new THREE.Vector3(tx * 0.75, 0.35, 8.9 + (tz - 8.9) * 0.75),
        new THREE.Vector3(tx, 0.25, tz),
      ];
    } else if (ball.extraType) {
      outcome = 'extra';
      duration = 1.9;
      points = [
        p0,
        pBounce,
        new THREE.Vector3(1.65, 1.05, 10.6),
        new THREE.Vector3(1.85, 0.85, 13.4),
      ];
    } else if (ball.batsmanRuns === 0) {
      outcome = 'dot';
      duration = 1.85;
      points = [
        p0,
        pBounce,
        pBat,
        new THREE.Vector3(dirX * 3.8, 0.26, 8.9 + dirZ * 3.2),
      ];
    } else {
      outcome = 'runs';
      duration = 2.5 + ball.batsmanRuns * 0.45;
      const dist = 10 + ball.batsmanRuns * 4.5;
      const tx = dirX * dist;
      const tz = dirZ * dist;
      points = [
        p0,
        pBounce,
        pBat,
        new THREE.Vector3(tx * 0.5, 2.2, 8.9 + (tz - 8.9) * 0.5),
        new THREE.Vector3(tx, 0.25, tz),
      ];
    }

    const curve = new THREE.CatmullRomCurve3(points);
    const lastPt = points[points.length - 1];
    this.ballLandingTarget.copy(lastPt);

    // Choose nearest & second-nearest outfielders to sprint and chase/catch this ball
    let bestIdx = -1;
    let bestDist = Infinity;
    let secondIdx = -1;
    let secondDist = Infinity;
    for (let i = 0; i < this.fielders.length; i++) {
      const bp = this.fielders[i].basePosition;
      const d = Math.hypot(bp.x - lastPt.x, bp.z - lastPt.z);
      if (d < bestDist) {
        secondDist = bestDist;
        secondIdx = bestIdx;
        bestDist = d;
        bestIdx = i;
      } else if (d < secondDist) {
        secondDist = d;
        secondIdx = i;
      }
    }
    this.chasingFielderIdx = outcome === 'wicket' ? -1 : bestIdx;
    this.supportFielderIdx = outcome === 'wicket' ? -1 : secondIdx;

    this.runningStartedForFlight = false;
    this.pendingRunsToStart = outcome === 'runs' && ball.batsmanRuns >= 1 ? ball.batsmanRuns : 0;

    this.activeFlight = {
      active: true,
      elapsed: 0,
      duration,
      curve,
      outcome,
      batsmanRuns: ball.batsmanRuns,
      stumpsTriggered: false,
      burstTriggered: false,
    };

    // Reset stumps cleanly before launching delivery
    this.resetStrikerStumps();

    // Queue umpire signals for boundaries/extras (wicket celebration triggers right when ball hits stumps!)
    if (outcome === 'six') {
      this.umpireSignal = 'six';
      this.umpireSignalTimer = 2.8;
      this.crowdExcitement = 1.0;
    } else if (outcome === 'four') {
      this.umpireSignal = 'four';
      this.umpireSignalTimer = 2.4;
      this.crowdExcitement = 0.72;
    } else if (ball.extraType === 'wide') {
      this.umpireSignal = 'wide';
      this.umpireSignalTimer = 2.2;
      this.crowdExcitement = 0.25;
    } else if (outcome !== 'wicket') {
      this.umpireSignal = 'none';
      this.umpireSignalTimer = 0;
    }
  }

  private beginRunningBetweenWickets(totalRuns: number): void {
    this.runningActive = true;
    this.runsTotal = Math.max(1, Math.min(4, totalRuns));
    this.runLegIndex = 0;
    this.runLegElapsed = 0;
    this.activeRunBatter = this.batterPlayer;
    this.activeRunNonStriker = this.nonStrikerPlayer;
    if (this.batterPlayer) {
      this.batterPlayer.basePosition.copy(this.strikerCreasePos);
      this.batterPlayer.baseYaw = this.strikerCreaseYaw;
    }
    if (this.nonStrikerPlayer) {
      this.nonStrikerPlayer.basePosition.copy(this.nonStrikerCreasePos);
      this.nonStrikerPlayer.baseYaw = this.nonStrikerCreaseYaw;
    }
  }

  private finishRunningBetweenWickets(): void {
    this.runningActive = false;
    // Odd number of runs swaps striker & non-striker ends!
    if (this.runsTotal % 2 === 1 && this.activeRunBatter && this.activeRunNonStriker) {
      this.batterPlayer = this.activeRunNonStriker;
      this.nonStrikerPlayer = this.activeRunBatter;
      this.batterPlayer.basePosition.copy(this.strikerCreasePos);
      this.batterPlayer.baseYaw = this.strikerCreaseYaw;
      this.nonStrikerPlayer.basePosition.copy(this.nonStrikerCreasePos);
      this.nonStrikerPlayer.baseYaw = this.nonStrikerCreaseYaw;
    }
    this.activeRunBatter = null;
    this.activeRunNonStriker = null;
    this.runsTotal = 0;
    this.runLegIndex = 0;
    this.runLegElapsed = 0;

    if (this.pendingOverChange) {
      this.beginOverChange();
    } else if (!this.activeFlight || !this.activeFlight.active) {
      this.scenePhase = 'idle';
      this.idleCooldown = 0.95;
    }
  }

  private getKeeperGloveWorldPos(out: THREE.Vector3): THREE.Vector3 {
    if (!this.keeperPlayer) {
      return out.set(0.08, 1.1, 12.2);
    }
    const ky = this.keeperPlayer.root.rotation.y;
    out.set(
      this.keeperPlayer.root.position.x + Math.sin(ky) * 0.56,
      this.keeperPlayer.hips.position.y + 0.34,
      this.keeperPlayer.root.position.z + Math.cos(ky) * 0.56
    );
    return out;
  }

  private beginReturnBallToKeeper(outcome: BallFlight['outcome']): void {
    this.heroBall.visible = true;
    this.ballShadow.visible = true;
    if (outcome === 'extra') {
      // Keeper collects wides/extras cleanly right behind the stumps
      this.ballReturnPhase = 'held_by_keeper';
      return;
    }
    this.ballReturnStartPos.copy(this.heroBall.position);
    this.ballReturnElapsed = 0;
    const dist = this.ballReturnStartPos.distanceTo(this.keeperPlayer.root.position);
    this.ballReturnDuration = THREE.MathUtils.clamp(0.65 + dist * 0.025, 0.72, 1.45);
    this.ballReturnPeakHeight = outcome === 'six' ? 4.4 : outcome === 'four' ? 3.2 : 2.2;
    this.ballReturnPhase = 'returning_to_keeper';
  }

  private beginBatterReplacement(): void {
    this.scenePhase = 'batter_walk';
    this.batterWalkTimer = 0;
    this.ballReturnPhase = 'none';
    this.heroBall.visible = false;
    this.ballShadow.visible = false;
    this.chasingFielderIdx = -1;
    this.supportFielderIdx = -1;

    this.outgoingBatter = this.batterPlayer;
    this.incomingBatter = this.incomingBatterPlayer;

    // Position the new batter visibly inside the pavilion entrance facing the pitch
    this.incomingBatter.root.position.copy(this.pavilionInStart);
    this.incomingBatter.root.rotation.y = Math.PI * 0.5;
    this.incomingBatter.root.visible = true;
    applyRoleRestPose(this.incomingBatter, 'batter');
  }

  private finishBatterReplacement(): void {
    const prevOut = this.outgoingBatter;
    const prevIn = this.incomingBatter;

    if (prevOut) {
      prevOut.root.visible = false;
      prevOut.root.position.copy(this.pavilionInStart);
      prevOut.root.rotation.y = Math.PI * 0.5;
      applyRoleRestPose(prevOut, 'batter');
    }
    if (prevIn) {
      prevIn.basePosition.copy(this.strikerCreasePos);
      prevIn.baseYaw = this.strikerCreaseYaw;
      prevIn.root.position.copy(this.strikerCreasePos);
      prevIn.root.rotation.y = this.strikerCreaseYaw;
      applyRoleRestPose(prevIn, 'batter');
      this.batterPlayer = prevIn;
    }
    if (prevOut) {
      this.incomingBatterPlayer = prevOut;
    }

    this.outgoingBatter = null;
    this.incomingBatter = null;

    if (this.pendingOverChange) {
      this.beginOverChange();
    } else {
      this.scenePhase = 'idle';
      this.idleCooldown = 1.05;
    }
  }

  private beginOverChange(): void {
    this.scenePhase = 'over_change';
    this.overChangeTimer = 5.8;
    this.ballReturnPhase = 'none';
    this.heroBall.visible = false;
    this.ballShadow.visible = false;
    this.chasingFielderIdx = -1;
    this.supportFielderIdx = -1;

    // Swap striker & non-striker roles AND keep each crease's exact stance coordinates
    const prevBatter = this.batterPlayer;
    const prevNonStriker = this.nonStrikerPlayer;

    prevNonStriker.basePosition.copy(this.strikerCreasePos);
    prevNonStriker.baseYaw = this.strikerCreaseYaw;
    prevBatter.basePosition.copy(this.nonStrikerCreasePos);
    prevBatter.baseYaw = this.nonStrikerCreaseYaw;
    this.batterPlayer = prevNonStriker;
    this.nonStrikerPlayer = prevBatter;

    // Rotate all 9 fielders by 2 positions around the oval so everyone visibly walks & swaps!
    const saved = this.fielders.map((f) => f.basePosition.clone());
    const n = this.fielders.length;
    for (let i = 0; i < n; i++) {
      const next = saved[(i + 2) % n];
      this.fielders[i].basePosition.copy(next);
      this.fielders[i].baseYaw = Math.atan2(0 - next.x, 8.75 - next.z);
    }
  }

  private shatterStrikerStumps(): void {
    this.strikerStumpsTimer = 4.6;
    this.wicketCelebrationTimer = 4.8;
    this.scenePhase = 'wicket_celebration';
    this.ballReturnPhase = 'none';
    this.heroBall.visible = false;
    this.ballShadow.visible = false;
    this.umpireSignal = 'wicket';
    this.umpireSignalTimer = 4.8;
    this.crowdExcitement = 1.0;
    this.cameraShake = 0.45;
    this.strikerStumps.forEach((p, idx) => {
      p.vel.set((idx - 2) * 1.9 + (Math.random() - 0.5) * 1.6, 3.8 + Math.random() * 2.2, 4.6 + Math.random() * 3.0);
      p.angVel.set((Math.random() - 0.5) * 9, (Math.random() - 0.5) * 9, (Math.random() - 0.5) * 9);
    });
    this.spawnBurst(new THREE.Vector3(0, 1.15, 10.1), 0xef4444, 24);
  }

  private resetStrikerStumps(): void {
    this.strikerStumpsTimer = 0;
    this.strikerStumps.forEach((p) => {
      p.mesh.position.copy(p.basePos);
      p.mesh.rotation.copy(p.baseRot);
      p.vel.set(0, 0, 0);
      p.angVel.set(0, 0, 0);
    });
  }

  private spawnBurst(origin: THREE.Vector3, colorHex: number, count: number): void {
    const mat = new THREE.MeshBasicMaterial({ color: colorHex });
    this.disposableMats.push(mat);
    for (let i = 0; i < count; i++) {
      const m = new THREE.Mesh(this.burstGeo, mat);
      m.position.copy(origin);
      this.scene.add(m);
      this.burstParticles.push({
        mesh: m,
        vel: new THREE.Vector3(
          (Math.random() - 0.5) * 9,
          3.2 + Math.random() * 6.5,
          (Math.random() - 0.5) * 9
        ),
        life: 0,
        maxLife: 0.9 + Math.random() * 0.55,
      });
    }
  }

  private afterDraw(cb: () => void): void {
    const gl = this.renderer.getContext() as WebGL2RenderingContext;
    const sync = gl.fenceSync ? gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0) : null;
    gl.flush();
    const poll = () => {
      if (this.disposed) return;
      const state = sync && gl.getSyncParameter ? gl.getSyncParameter(sync, gl.SYNC_STATUS) : gl.SIGNALED;
      if (state === gl.UNSIGNALED) {
        this.frameId = window.setTimeout(poll, 5);
      } else {
        if (sync && gl.deleteSync) gl.deleteSync(sync);
        this.frameId = window.setTimeout(cb, 80);
      }
    };
    this.frameId = window.setTimeout(poll, 5);
  }

  private animatePlayers(dt: number, ballProgress: number): void {
    const t = this.totalTime;
    const isCelebratingWicket = this.scenePhase === 'wicket_celebration';
    const isOverChange = this.scenePhase === 'over_change';

    // Helper: smooth walking/running stride toward a world target position
    const movePlayerToward = (
      p: ArticulatedPlayer,
      tx: number,
      tz: number,
      speed: number,
      strideFreq: number,
      strideAmp: number,
      hipBaseY: number
    ): number => {
      const dx = tx - p.root.position.x;
      const dz = tz - p.root.position.z;
      const dist = Math.hypot(dx, dz);
      if (dist > 0.14) {
        const step = Math.min(dist, speed * dt);
        p.root.position.x += (dx / dist) * step;
        p.root.position.z += (dz / dist) * step;
        const moveYaw = Math.atan2(dx, dz);
        // Smooth yaw turn toward travel direction
        const diff = Math.atan2(Math.sin(moveYaw - p.root.rotation.y), Math.cos(moveYaw - p.root.rotation.y));
        p.root.rotation.y += diff * Math.min(1, dt * 8);
        const phase = t * strideFreq + p.idlePhase;
        p.hips.position.y = hipBaseY + Math.abs(Math.sin(phase)) * 0.11;
        p.leftHip.rotation.x = Math.sin(phase) * strideAmp;
        p.rightHip.rotation.x = -Math.sin(phase) * strideAmp;
        p.leftKnee.rotation.x = Math.max(0, -Math.sin(phase) * strideAmp * 0.85);
        p.rightKnee.rotation.x = Math.max(0, Math.sin(phase) * strideAmp * 0.85);
        p.leftShoulder.rotation.x = -Math.sin(phase) * strideAmp * 0.7;
        p.rightShoulder.rotation.x = Math.sin(phase) * strideAmp * 0.7;
        p.torso.rotation.x = strideAmp > 0.6 ? 0.3 : 0.14;
      } else {
        const diff = Math.atan2(Math.sin(p.baseYaw - p.root.rotation.y), Math.cos(p.baseYaw - p.root.rotation.y));
        p.root.rotation.y += diff * Math.min(1, dt * 6);
        p.leftHip.rotation.x = THREE.MathUtils.damp(p.leftHip.rotation.x, 0, 5.0, dt);
        p.rightHip.rotation.x = THREE.MathUtils.damp(p.rightHip.rotation.x, 0, 5.0, dt);
        p.leftKnee.rotation.x = THREE.MathUtils.damp(p.leftKnee.rotation.x, 0.08, 5.0, dt);
        p.rightKnee.rotation.x = THREE.MathUtils.damp(p.rightKnee.rotation.x, 0.08, 5.0, dt);
      }
      return dist;
    };

    // After wicket celebration: dismissed batter walks OFF out of the stadium while new batter walks IN!
    // Bowler, keeper, non-striker, umpire & fielders ALL stay completely still until swap finishes.
    if (this.scenePhase === 'batter_walk') {
      if (this.outgoingBatter) {
        const dOut = movePlayerToward(
          this.outgoingBatter,
          this.pavilionOutTarget.x,
          this.pavilionOutTarget.z,
          5.3,
          6.8,
          0.46,
          1.12
        );
        this.outgoingBatter.head.rotation.x = 0.28; // dejected bowed head walking off
        this.outgoingBatter.torso.rotation.x = 0.22;
        if (this.outgoingBatter.batGroup) {
          this.outgoingBatter.batGroup.rotation.x = 0.65;
        }
        if (dOut < 0.85) {
          this.outgoingBatter.root.visible = false;
        }
      }

      if (this.incomingBatter) {
        const dIn = movePlayerToward(
          this.incomingBatter,
          this.strikerCreasePos.x,
          this.strikerCreasePos.z,
          5.3,
          7.2,
          0.48,
          1.12
        );
        this.incomingBatter.head.rotation.x = -0.06; // confident upright walk to crease
        this.incomingBatter.torso.rotation.x = 0.1;
        if (this.incomingBatter.batGroup) {
          this.incomingBatter.batGroup.rotation.x = 0.52;
        }
        if (dIn < 0.35) {
          const faceDiff = Math.atan2(
            Math.sin(this.strikerCreaseYaw - this.incomingBatter.root.rotation.y),
            Math.cos(this.strikerCreaseYaw - this.incomingBatter.root.rotation.y)
          );
          this.incomingBatter.root.rotation.y += faceDiff * Math.min(1, dt * 8);
        }
      }

      // Bowler stands completely still at bowling mark (no run-up, no bowling)
      if (this.bowlerPlayer) {
        this.bowlerPlayer.hips.position.y = THREE.MathUtils.damp(this.bowlerPlayer.hips.position.y, 1.15, 4, dt);
        this.bowlerPlayer.torso.rotation.x = THREE.MathUtils.damp(this.bowlerPlayer.torso.rotation.x, 0.08, 4, dt);
        this.bowlerPlayer.leftHip.rotation.x = THREE.MathUtils.damp(this.bowlerPlayer.leftHip.rotation.x, 0, 5, dt);
        this.bowlerPlayer.rightHip.rotation.x = THREE.MathUtils.damp(this.bowlerPlayer.rightHip.rotation.x, 0, 5, dt);
        this.bowlerPlayer.leftShoulder.rotation.set(-0.08, 0, 0.14);
        this.bowlerPlayer.rightShoulder.rotation.set(-0.08, 0, -0.14);
      }

      // Wicketkeeper stands completely STILL behind the stumps (zero movement!)
      if (this.keeperPlayer) {
        this.keeperPlayer.hips.position.y = THREE.MathUtils.damp(this.keeperPlayer.hips.position.y, 1.12, 4, dt);
        this.keeperPlayer.torso.rotation.set(0.08, 0, 0);
        this.keeperPlayer.leftHip.rotation.x = THREE.MathUtils.damp(this.keeperPlayer.leftHip.rotation.x, 0, 5, dt);
        this.keeperPlayer.rightHip.rotation.x = THREE.MathUtils.damp(this.keeperPlayer.rightHip.rotation.x, 0, 5, dt);
        this.keeperPlayer.leftKnee.rotation.x = THREE.MathUtils.damp(this.keeperPlayer.leftKnee.rotation.x, 0.08, 5, dt);
        this.keeperPlayer.rightKnee.rotation.x = THREE.MathUtils.damp(this.keeperPlayer.rightKnee.rotation.x, 0.08, 5, dt);
        this.keeperPlayer.leftShoulder.rotation.set(-0.12, 0, 0.16);
        this.keeperPlayer.rightShoulder.rotation.set(-0.12, 0, -0.16);
        this.keeperPlayer.head.rotation.set(-0.05, 0, 0);
      }

      // Fielders & non-striker calmly hold position without jumping or chasing
      for (let i = 0; i < this.fielders.length; i++) {
        const f = this.fielders[i];
        f.hips.position.y = THREE.MathUtils.damp(f.hips.position.y, 1.12, 4, dt);
        f.torso.rotation.set(0.08, 0, 0);
        f.leftHip.rotation.x = THREE.MathUtils.damp(f.leftHip.rotation.x, 0, 5, dt);
        f.rightHip.rotation.x = THREE.MathUtils.damp(f.rightHip.rotation.x, 0, 5, dt);
        f.leftKnee.rotation.x = THREE.MathUtils.damp(f.leftKnee.rotation.x, 0.08, 5, dt);
        f.rightKnee.rotation.x = THREE.MathUtils.damp(f.rightKnee.rotation.x, 0.08, 5, dt);
        f.leftShoulder.rotation.set(-0.12, 0, 0.15);
        f.rightShoulder.rotation.set(-0.12, 0, -0.15);
      }

      if (this.nonStrikerPlayer) {
        this.nonStrikerPlayer.hips.position.y = THREE.MathUtils.damp(this.nonStrikerPlayer.hips.position.y, 1.13, 4, dt);
        this.nonStrikerPlayer.torso.rotation.set(0.08, 0, 0);
        this.nonStrikerPlayer.leftHip.rotation.x = THREE.MathUtils.damp(this.nonStrikerPlayer.leftHip.rotation.x, 0, 5, dt);
        this.nonStrikerPlayer.rightHip.rotation.x = THREE.MathUtils.damp(this.nonStrikerPlayer.rightHip.rotation.x, 0, 5, dt);
      }

      if (this.umpirePlayer) {
        this.umpirePlayer.rightShoulder.rotation.set(0.08, 0, -0.1);
        this.umpirePlayer.leftShoulder.rotation.set(0.08, 0, 0.1);
      }
      return;
    }

    // During end-of-over break, ALL players visibly walk and exchange places (ball stopped!)
    if (isOverChange) {
      movePlayerToward(this.batterPlayer, this.batterPlayer.basePosition.x, this.batterPlayer.basePosition.z, 3.8, 6.2, 0.42, 1.12);
      movePlayerToward(this.nonStrikerPlayer, this.nonStrikerPlayer.basePosition.x, this.nonStrikerPlayer.basePosition.z, 3.8, 6.2, 0.42, 1.12);
      movePlayerToward(this.bowlerPlayer, this.bowlerPlayer.basePosition.x - 1.2, this.bowlerPlayer.basePosition.z + 2.5, 3.0, 5.2, 0.34, 1.15);
      movePlayerToward(this.keeperPlayer, this.keeperPlayer.basePosition.x, this.keeperPlayer.basePosition.z + 1.4, 3.0, 5.2, 0.34, 1.06);
      for (let i = 0; i < this.fielders.length; i++) {
        const f = this.fielders[i];
        movePlayerToward(f, f.basePosition.x, f.basePosition.z, 5.2, 6.8, 0.44, 1.12);
      }
      if (this.umpirePlayer) {
        this.umpirePlayer.rightShoulder.rotation.set(0.08, 0, -0.1);
        this.umpirePlayer.leftShoulder.rotation.set(0.08, 0, 0.1);
      }
      return;
    }

    // 1. Bowler run-up + overarm bowling release OR jubilant 4.8s wicket celebration
    if (this.bowlerPlayer) {
      if (isCelebratingWicket) {
        // Sprint happily toward the middle jumping & pumping both arms overhead
        const jump = Math.abs(Math.sin(t * 7.5)) * 0.45;
        this.bowlerPlayer.root.position.z = THREE.MathUtils.damp(
          this.bowlerPlayer.root.position.z,
          this.bowlerPlayer.basePosition.z + 5.2,
          2.2,
          dt
        );
        this.bowlerPlayer.root.position.x = THREE.MathUtils.damp(
          this.bowlerPlayer.root.position.x,
          -0.25,
          2.2,
          dt
        );
        this.bowlerPlayer.hips.position.y = 1.16 + jump;
        this.bowlerPlayer.torso.rotation.x = -0.1 + Math.sin(t * 9) * 0.08;
        this.bowlerPlayer.rightShoulder.rotation.set(
          -0.3,
          0,
          -2.45 + Math.sin(t * 11) * 0.35
        );
        this.bowlerPlayer.leftShoulder.rotation.set(
          -0.3,
          0,
          2.45 - Math.sin(t * 11 + 0.6) * 0.35
        );
        this.bowlerPlayer.leftHip.rotation.x = Math.sin(t * 10) * 0.35;
        this.bowlerPlayer.rightHip.rotation.x = -Math.sin(t * 10) * 0.35;
      } else if (ballProgress >= 0 && ballProgress < 0.34) {
        const p = ballProgress / 0.34;
        const ease = 1 - Math.pow(1 - p, 2);
        this.bowlerPlayer.root.position.z = this.bowlerPlayer.basePosition.z + ease * 2.1;
        this.bowlerPlayer.root.position.x = THREE.MathUtils.damp(
          this.bowlerPlayer.root.position.x,
          this.bowlerPlayer.basePosition.x,
          4.0,
          dt
        );
        this.bowlerPlayer.hips.position.y = 1.16 + Math.sin(p * Math.PI) * 0.14;
        // Overarm bowling wheel
        this.bowlerPlayer.rightShoulder.rotation.set(-Math.PI * 0.9 - p * Math.PI * 1.45, 0, -0.15);
        this.bowlerPlayer.leftShoulder.rotation.set(-0.5 + Math.sin(p * Math.PI) * 0.8, 0, 0.15);
        this.bowlerPlayer.torso.rotation.x = 0.14 + p * 0.32;
        this.bowlerPlayer.leftHip.rotation.x = Math.sin(p * Math.PI * 2) * 0.55;
        this.bowlerPlayer.rightHip.rotation.x = -Math.sin(p * Math.PI * 2) * 0.55;
      } else {
        // Return calmly to bowling mark with natural athletic breathing
        this.bowlerPlayer.root.position.z = THREE.MathUtils.damp(
          this.bowlerPlayer.root.position.z,
          this.bowlerPlayer.basePosition.z,
          3.0,
          dt
        );
        this.bowlerPlayer.root.position.x = THREE.MathUtils.damp(
          this.bowlerPlayer.root.position.x,
          this.bowlerPlayer.basePosition.x,
          3.0,
          dt
        );
        this.bowlerPlayer.hips.position.y = THREE.MathUtils.damp(
          this.bowlerPlayer.hips.position.y,
          1.16 + Math.sin(t * 2.2) * 0.025,
          4.5,
          dt
        );
        this.bowlerPlayer.rightShoulder.rotation.x = THREE.MathUtils.damp(
          this.bowlerPlayer.rightShoulder.rotation.x,
          -0.45 + Math.sin(t * 2.2) * 0.06,
          4.0,
          dt
        );
        this.bowlerPlayer.rightShoulder.rotation.z = THREE.MathUtils.damp(
          this.bowlerPlayer.rightShoulder.rotation.z,
          -0.2,
          4.0,
          dt
        );
        this.bowlerPlayer.leftShoulder.rotation.x = THREE.MathUtils.damp(
          this.bowlerPlayer.leftShoulder.rotation.x,
          -0.6,
          4.0,
          dt
        );
        this.bowlerPlayer.leftShoulder.rotation.z = THREE.MathUtils.damp(
          this.bowlerPlayer.leftShoulder.rotation.z,
          0.18,
          4.0,
          dt
        );
        this.bowlerPlayer.torso.rotation.x = THREE.MathUtils.damp(
          this.bowlerPlayer.torso.rotation.x,
          0.16,
          4.0,
          dt
        );
        this.bowlerPlayer.leftHip.rotation.x = THREE.MathUtils.damp(
          this.bowlerPlayer.leftHip.rotation.x,
          0,
          4.0,
          dt
        );
        this.bowlerPlayer.rightHip.rotation.x = THREE.MathUtils.damp(
          this.bowlerPlayer.rightHip.rotation.x,
          0,
          4.0,
          dt
        );
      }
    }

    // 2. Striker & Non-Striker: running between wickets on 1/2/3 runs, backlift/swing, or slump on wicket
    const animateRunner = (p: ArticulatedPlayer, startZ: number, endZ: number, laneX: number, pProgress: number) => {
      const eased = pProgress < 0.5
        ? 2 * pProgress * pProgress
        : 1 - Math.pow(-2 * pProgress + 2, 2) / 2;
      const targetZ = THREE.MathUtils.lerp(startZ, endZ, eased);
      p.root.position.x = THREE.MathUtils.damp(p.root.position.x, laneX, 7.5, dt);
      p.root.position.z = targetZ;

      const travelYaw = endZ < startZ ? Math.PI : 0;
      const diff = Math.atan2(
        Math.sin(travelYaw - p.root.rotation.y),
        Math.cos(travelYaw - p.root.rotation.y)
      );
      p.root.rotation.y += diff * Math.min(1, dt * 10);

      const stridePhase = t * 11.2 + p.idlePhase;
      p.hips.position.y = 1.09 + Math.abs(Math.sin(stridePhase)) * 0.12;
      p.torso.rotation.set(0.32, Math.sin(stridePhase) * 0.12, 0);
      p.head.rotation.set(-0.22, 0, 0);
      p.leftHip.rotation.x = Math.sin(stridePhase) * 0.68;
      p.rightHip.rotation.x = -Math.sin(stridePhase) * 0.68;
      p.leftKnee.rotation.x = Math.max(0.1, -Math.sin(stridePhase) * 0.65);
      p.rightKnee.rotation.x = Math.max(0.1, Math.sin(stridePhase) * 0.65);
      p.leftShoulder.rotation.set(-Math.sin(stridePhase) * 0.58, 0, 0.18);
      p.rightShoulder.rotation.set(Math.sin(stridePhase) * 0.52 - 0.25, 0, -0.2);
      if (p.batGroup) {
        p.batGroup.rotation.x = 0.55;
      }
    };

    if (this.runningActive && this.activeRunBatter && this.activeRunNonStriker) {
      const legProgress = Math.min(1, this.runLegElapsed / this.runLegDuration);
      const isEvenLeg = this.runLegIndex % 2 === 0;
      const batterStartZ = isEvenLeg ? this.strikerCreasePos.z : this.nonStrikerCreasePos.z;
      const batterEndZ = isEvenLeg ? this.nonStrikerCreasePos.z : this.strikerCreasePos.z;
      const nsStartZ = isEvenLeg ? this.nonStrikerCreasePos.z : this.strikerCreasePos.z;
      const nsEndZ = isEvenLeg ? this.strikerCreasePos.z : this.nonStrikerCreasePos.z;

      animateRunner(this.activeRunBatter, batterStartZ, batterEndZ, 0.85, legProgress);
      animateRunner(this.activeRunNonStriker, nsStartZ, nsEndZ, -0.85, legProgress);
    } else {
      if (this.batterPlayer) {
        // Settle striker smoothly back to exact crease stance
        this.batterPlayer.root.position.x = THREE.MathUtils.damp(
          this.batterPlayer.root.position.x,
          this.batterPlayer.basePosition.x,
          4.2,
          dt
        );
        this.batterPlayer.root.position.z = THREE.MathUtils.damp(
          this.batterPlayer.root.position.z,
          this.batterPlayer.basePosition.z,
          4.2,
          dt
        );
        const bDiff = Math.atan2(
          Math.sin(this.batterPlayer.baseYaw - this.batterPlayer.root.rotation.y),
          Math.cos(this.batterPlayer.baseYaw - this.batterPlayer.root.rotation.y)
        );
        this.batterPlayer.root.rotation.y += bDiff * Math.min(1, dt * 6);
        this.batterPlayer.leftHip.rotation.x = THREE.MathUtils.damp(this.batterPlayer.leftHip.rotation.x, 0.08, 5, dt);
        this.batterPlayer.rightHip.rotation.x = THREE.MathUtils.damp(this.batterPlayer.rightHip.rotation.x, -0.08, 5, dt);
        this.batterPlayer.leftKnee.rotation.x = THREE.MathUtils.damp(this.batterPlayer.leftKnee.rotation.x, 0.22, 5, dt);
        this.batterPlayer.rightKnee.rotation.x = THREE.MathUtils.damp(this.batterPlayer.rightKnee.rotation.x, 0.22, 5, dt);

        if (isCelebratingWicket) {
          this.batterPlayer.torso.rotation.x = THREE.MathUtils.damp(
            this.batterPlayer.torso.rotation.x,
            0.42,
            3.0,
            dt
          );
          this.batterPlayer.head.rotation.x = THREE.MathUtils.damp(
            this.batterPlayer.head.rotation.x,
            0.35,
            3.0,
            dt
          );
          this.batterPlayer.rightShoulder.rotation.x = THREE.MathUtils.damp(
            this.batterPlayer.rightShoulder.rotation.x,
            -0.22,
            3.0,
            dt
          );
          this.batterPlayer.leftShoulder.rotation.x = THREE.MathUtils.damp(
            this.batterPlayer.leftShoulder.rotation.x,
            -0.3,
            3.0,
            dt
          );
        } else if (ballProgress >= 0.16 && ballProgress < 0.78) {
          this.batterPlayer.torso.rotation.x = THREE.MathUtils.damp(
            this.batterPlayer.torso.rotation.x,
            0.26,
            5.0,
            dt
          );
          this.batterPlayer.head.rotation.x = THREE.MathUtils.damp(
            this.batterPlayer.head.rotation.x,
            -0.16,
            5.0,
            dt
          );
          if (ballProgress < 0.36) {
            const lift = (ballProgress - 0.16) / 0.2;
            this.batterPlayer.torso.rotation.y = THREE.MathUtils.lerp(-0.35, -0.78, lift);
            this.batterPlayer.rightShoulder.rotation.x = THREE.MathUtils.lerp(-0.68, -1.65, lift);
            this.batterPlayer.leftShoulder.rotation.x = THREE.MathUtils.lerp(-0.85, -1.35, lift);
          } else {
            const swing = Math.min(1, (ballProgress - 0.36) / 0.26);
            const ease = 1 - Math.pow(1 - swing, 3);
            const isLofted = this.activeFlight?.outcome === 'six';
            this.batterPlayer.torso.rotation.y = THREE.MathUtils.lerp(-0.78, 0.58, ease);
            this.batterPlayer.rightShoulder.rotation.x = THREE.MathUtils.lerp(
              -1.65,
              isLofted ? -2.35 : -1.25,
              ease
            );
            this.batterPlayer.leftShoulder.rotation.x = THREE.MathUtils.lerp(-1.35, -1.65, ease);
            if (this.batterPlayer.batGroup) {
              this.batterPlayer.batGroup.rotation.x = THREE.MathUtils.lerp(
                0.35,
                isLofted ? -0.95 : -0.45,
                ease
              );
            }
          }
        } else {
          this.batterPlayer.hips.position.y = 1.07 + Math.sin(t * 2.8) * 0.018;
          this.batterPlayer.torso.rotation.x = THREE.MathUtils.damp(
            this.batterPlayer.torso.rotation.x,
            0.26,
            4.2,
            dt
          );
          this.batterPlayer.head.rotation.x = THREE.MathUtils.damp(
            this.batterPlayer.head.rotation.x,
            -0.16,
            4.2,
            dt
          );
          this.batterPlayer.torso.rotation.y = THREE.MathUtils.damp(
            this.batterPlayer.torso.rotation.y,
            -0.35,
            4.2,
            dt
          );
          this.batterPlayer.rightShoulder.rotation.x = THREE.MathUtils.damp(
            this.batterPlayer.rightShoulder.rotation.x,
            -0.68,
            4.2,
            dt
          );
          this.batterPlayer.leftShoulder.rotation.x = THREE.MathUtils.damp(
            this.batterPlayer.leftShoulder.rotation.x,
            -0.85,
            4.2,
            dt
          );
          if (this.batterPlayer.batGroup) {
            this.batterPlayer.batGroup.rotation.x = THREE.MathUtils.damp(
              this.batterPlayer.batGroup.rotation.x,
              0.35,
              4.2,
              dt
            );
          }
        }
      }

      // 3. Non-striker subtle backing-up stance & smooth crease return
      if (this.nonStrikerPlayer) {
        this.nonStrikerPlayer.root.position.x = THREE.MathUtils.damp(
          this.nonStrikerPlayer.root.position.x,
          this.nonStrikerPlayer.basePosition.x,
          4.2,
          dt
        );
        this.nonStrikerPlayer.root.position.z = THREE.MathUtils.damp(
          this.nonStrikerPlayer.root.position.z,
          this.nonStrikerPlayer.basePosition.z,
          4.2,
          dt
        );
        const nsDiff = Math.atan2(
          Math.sin(this.nonStrikerPlayer.baseYaw - this.nonStrikerPlayer.root.rotation.y),
          Math.cos(this.nonStrikerPlayer.baseYaw - this.nonStrikerPlayer.root.rotation.y)
        );
        this.nonStrikerPlayer.root.rotation.y += nsDiff * Math.min(1, dt * 6);
        this.nonStrikerPlayer.hips.position.y = 1.14 + Math.sin(t * 2.2 + 1.1) * 0.016;
        this.nonStrikerPlayer.torso.rotation.x = THREE.MathUtils.damp(this.nonStrikerPlayer.torso.rotation.x, 0.14, 4.5, dt);
        this.nonStrikerPlayer.leftHip.rotation.x = THREE.MathUtils.damp(this.nonStrikerPlayer.leftHip.rotation.x, 0, 5, dt);
        this.nonStrikerPlayer.rightHip.rotation.x = THREE.MathUtils.damp(this.nonStrikerPlayer.rightHip.rotation.x, 0, 5, dt);
        this.nonStrikerPlayer.leftKnee.rotation.x = THREE.MathUtils.damp(this.nonStrikerPlayer.leftKnee.rotation.x, 0.12, 5, dt);
        this.nonStrikerPlayer.rightKnee.rotation.x = THREE.MathUtils.damp(this.nonStrikerPlayer.rightKnee.rotation.x, 0.12, 5, dt);
        this.nonStrikerPlayer.head.rotation.y = Math.sin(t * 1.4) * 0.14;
      }
    }

    // 4. Wicketkeeper dynamically tracks the ball (lateral dive/sidestep, height crouch/rise, gloves follow) OR celebrates wicket!
    if (this.keeperPlayer) {
      if (isCelebratingWicket) {
        const jump = Math.abs(Math.sin(t * 8.2 + 0.5)) * 0.42;
        this.keeperPlayer.root.position.x = THREE.MathUtils.damp(
          this.keeperPlayer.root.position.x,
          0.15,
          2.6,
          dt
        );
        this.keeperPlayer.root.position.z = THREE.MathUtils.damp(
          this.keeperPlayer.root.position.z,
          10.6,
          2.6,
          dt
        );
        this.keeperPlayer.hips.position.y = THREE.MathUtils.damp(
          this.keeperPlayer.hips.position.y,
          1.16 + jump,
          6.0,
          dt
        );
        this.keeperPlayer.torso.rotation.set(-0.08, 0, Math.sin(t * 9) * 0.08);
        this.keeperPlayer.leftHip.rotation.x = THREE.MathUtils.damp(
          this.keeperPlayer.leftHip.rotation.x,
          Math.sin(t * 9) * 0.25,
          5.0,
          dt
        );
        this.keeperPlayer.rightHip.rotation.x = THREE.MathUtils.damp(
          this.keeperPlayer.rightHip.rotation.x,
          -Math.sin(t * 9) * 0.25,
          5.0,
          dt
        );
        this.keeperPlayer.leftKnee.rotation.x = THREE.MathUtils.damp(
          this.keeperPlayer.leftKnee.rotation.x,
          0.12,
          5.0,
          dt
        );
        this.keeperPlayer.rightKnee.rotation.x = THREE.MathUtils.damp(
          this.keeperPlayer.rightKnee.rotation.x,
          0.12,
          5.0,
          dt
        );
        this.keeperPlayer.rightShoulder.rotation.set(
          -0.25,
          0,
          -2.55 + Math.sin(t * 12) * 0.3
        );
        this.keeperPlayer.leftShoulder.rotation.set(
          -0.25,
          0,
          2.55 - Math.sin(t * 12 + 0.5) * 0.3
        );
      } else if (
        (this.activeFlight && this.activeFlight.active) ||
        this.ballReturnPhase === 'returning_to_keeper'
      ) {
        const bx = this.heroBall.position.x;
        const by = this.heroBall.position.y;
        const bz = this.heroBall.position.z;
        const isReturning = this.ballReturnPhase === 'returning_to_keeper';
        const isBehindStumps =
          !isReturning &&
          (bz >= 9.0 || this.activeFlight?.outcome === 'extra' || this.activeFlight?.outcome === 'dot');
        const targetX = THREE.MathUtils.clamp(bx * 0.92, -3.4, 3.4);
        // Run backward behind stumps trying to catch balls heading past the batter!
        const targetZ = isBehindStumps
          ? THREE.MathUtils.clamp(Math.max(this.keeperPlayer.basePosition.z, bz + 0.5), this.keeperPlayer.basePosition.z, 18.2)
          : this.keeperPlayer.basePosition.z;
        const lateralDelta = targetX - this.keeperPlayer.root.position.x;
        const depthDelta = targetZ - this.keeperPlayer.root.position.z;
        // Rise up and jump for high balls or crouch low for grubbers
        const targetHipY = THREE.MathUtils.clamp(0.76 + (by - 0.5) * 0.24, 0.78, 1.38);
        const crouchFactor = 1 - THREE.MathUtils.clamp((targetHipY - 0.78) / 0.55, 0, 1);

        this.keeperPlayer.root.position.x = THREE.MathUtils.damp(
          this.keeperPlayer.root.position.x,
          targetX,
          9.5,
          dt
        );
        this.keeperPlayer.root.position.z = THREE.MathUtils.damp(
          this.keeperPlayer.root.position.z,
          targetZ,
          7.5,
          dt
        );
        this.keeperPlayer.hips.position.y = THREE.MathUtils.damp(
          this.keeperPlayer.hips.position.y,
          targetHipY,
          8.0,
          dt
        );
        // Running stride while chasing back behind stumps
        if (Math.hypot(lateralDelta, depthDelta) > 0.35) {
          this.keeperPlayer.leftHip.rotation.x = Math.sin(t * 14) * 0.48;
          this.keeperPlayer.rightHip.rotation.x = -Math.sin(t * 14) * 0.48;
        } else {
          this.keeperPlayer.leftHip.rotation.x = THREE.MathUtils.damp(
            this.keeperPlayer.leftHip.rotation.x,
            -0.25 - crouchFactor * 0.7,
            6.5,
            dt
          );
          this.keeperPlayer.rightHip.rotation.x = THREE.MathUtils.damp(
            this.keeperPlayer.rightHip.rotation.x,
            -0.25 - crouchFactor * 0.7,
            6.5,
            dt
          );
        }
        // Lean toward the dive/catch direction
        this.keeperPlayer.torso.rotation.x = THREE.MathUtils.damp(
          this.keeperPlayer.torso.rotation.x,
          0.18 + crouchFactor * 0.38,
          7.0,
          dt
        );
        this.keeperPlayer.torso.rotation.z = THREE.MathUtils.damp(
          this.keeperPlayer.torso.rotation.z,
          THREE.MathUtils.clamp(-lateralDelta * 0.42, -0.62, 0.62),
          8.0,
          dt
        );
        this.keeperPlayer.leftKnee.rotation.x = THREE.MathUtils.damp(
          this.keeperPlayer.leftKnee.rotation.x,
          0.32 + crouchFactor * 0.85,
          6.5,
          dt
        );
        this.keeperPlayer.rightKnee.rotation.x = THREE.MathUtils.damp(
          this.keeperPlayer.rightKnee.rotation.x,
          0.32 + crouchFactor * 0.85,
          6.5,
          dt
        );
        // Gloved hands stretch wide upward/outward trying to catch the ball
        const armPitch = THREE.MathUtils.clamp(-0.85 - by * 0.34, -2.35, -0.5);
        const reachSide = THREE.MathUtils.clamp(lateralDelta * 0.45, -0.75, 0.75);
        this.keeperPlayer.leftShoulder.rotation.set(armPitch, 0.25, 0.25 + reachSide);
        this.keeperPlayer.rightShoulder.rotation.set(armPitch, -0.25, -0.25 + reachSide);
        // Head tracks the ball
        this.keeperPlayer.head.rotation.y = THREE.MathUtils.clamp(bx * 0.18, -0.52, 0.52);
        this.keeperPlayer.head.rotation.x = THREE.MathUtils.clamp(-0.2 - by * 0.14, -0.7, 0.1);
      } else {
        // Settle cleanly back into coiled ready crouch behind stumps
        this.keeperPlayer.root.position.x = THREE.MathUtils.damp(
          this.keeperPlayer.root.position.x,
          this.keeperPlayer.basePosition.x,
          3.2,
          dt
        );
        this.keeperPlayer.root.position.z = THREE.MathUtils.damp(
          this.keeperPlayer.root.position.z,
          this.keeperPlayer.basePosition.z,
          3.2,
          dt
        );
        this.keeperPlayer.hips.position.y = THREE.MathUtils.damp(
          this.keeperPlayer.hips.position.y,
          0.84 + Math.sin(t * 4.2) * 0.024,
          4.5,
          dt
        );
        this.keeperPlayer.torso.rotation.x = THREE.MathUtils.damp(
          this.keeperPlayer.torso.rotation.x,
          0.55,
          4.5,
          dt
        );
        this.keeperPlayer.torso.rotation.z = THREE.MathUtils.damp(
          this.keeperPlayer.torso.rotation.z,
          0,
          4.5,
          dt
        );
        this.keeperPlayer.leftHip.rotation.x = THREE.MathUtils.damp(
          this.keeperPlayer.leftHip.rotation.x,
          -0.95,
          4.5,
          dt
        );
        this.keeperPlayer.rightHip.rotation.x = THREE.MathUtils.damp(
          this.keeperPlayer.rightHip.rotation.x,
          -0.95,
          4.5,
          dt
        );
        this.keeperPlayer.leftKnee.rotation.x = THREE.MathUtils.damp(
          this.keeperPlayer.leftKnee.rotation.x,
          1.25,
          4.5,
          dt
        );
        this.keeperPlayer.rightKnee.rotation.x = THREE.MathUtils.damp(
          this.keeperPlayer.rightKnee.rotation.x,
          1.25,
          4.5,
          dt
        );
        this.keeperPlayer.leftShoulder.rotation.set(-0.65, 0.25, 0.25);
        this.keeperPlayer.rightShoulder.rotation.set(-0.65, -0.25, -0.25);
        this.keeperPlayer.head.rotation.set(-0.45, 0, 0);
      }
    }

    // 5. Umpire iconic cricket signals (holds OUT raised finger for full 4.8s wicket celebration!)
    if (this.umpirePlayer) {
      if (this.umpireSignalTimer > 0) {
        this.umpireSignalTimer -= dt;
        if (this.umpireSignal === 'wicket') {
          this.umpirePlayer.rightShoulder.rotation.set(0, 0, -Math.PI * 0.94);
          this.umpirePlayer.leftShoulder.rotation.set(0.08, 0, 0.1);
        } else if (this.umpireSignal === 'six') {
          this.umpirePlayer.rightShoulder.rotation.set(0, 0, -Math.PI * 0.94);
          this.umpirePlayer.leftShoulder.rotation.set(0, 0, Math.PI * 0.94);
        } else if (this.umpireSignal === 'four') {
          this.umpirePlayer.rightShoulder.rotation.set(-0.3, 0, -Math.PI * 0.48 + Math.sin(t * 10) * 0.32);
          this.umpirePlayer.leftShoulder.rotation.set(0.08, 0, 0.1);
        } else if (this.umpireSignal === 'wide') {
          this.umpirePlayer.rightShoulder.rotation.set(0, 0, -Math.PI * 0.5);
          this.umpirePlayer.leftShoulder.rotation.set(0, 0, Math.PI * 0.5);
        }
      } else {
        this.umpirePlayer.rightShoulder.rotation.x = THREE.MathUtils.damp(
          this.umpirePlayer.rightShoulder.rotation.x,
          0.08,
          4.5,
          dt
        );
        this.umpirePlayer.rightShoulder.rotation.z = THREE.MathUtils.damp(
          this.umpirePlayer.rightShoulder.rotation.z,
          -0.1,
          4.5,
          dt
        );
        this.umpirePlayer.leftShoulder.rotation.x = THREE.MathUtils.damp(
          this.umpirePlayer.leftShoulder.rotation.x,
          0.08,
          4.5,
          dt
        );
        this.umpirePlayer.leftShoulder.rotation.z = THREE.MathUtils.damp(
          this.umpirePlayer.leftShoulder.rotation.z,
          0.1,
          4.5,
          dt
        );
      }
    }

    // 6. Outfielders: sprint & leap to chase/catch live balls OR celebrate wicket OR return smoothly to positions
    for (let i = 0; i < this.fielders.length; i++) {
      const f = this.fielders[i];
      if (isCelebratingWicket) {
        // Run partway inward toward center pitch raising arms and jumping enthusiastically
        const targetX = f.basePosition.x * 0.42;
        const targetZ = f.basePosition.z * 0.42;
        movePlayerToward(f, targetX, targetZ, 7.2, 9.0, 0.45, 1.12);
        const jump = Math.abs(Math.sin(t * 7.2 + f.idlePhase)) * 0.38;
        f.hips.position.y = 1.12 + jump;
        f.rightShoulder.rotation.set(-0.25, 0, -2.5 + Math.sin(t * 10 + f.idlePhase) * 0.28);
        f.leftShoulder.rotation.set(-0.25, 0, 2.5 - Math.sin(t * 10 + f.idlePhase) * 0.28);
        f.torso.rotation.x = -0.05;
        f.torso.rotation.z = Math.sin(t * 6 + f.idlePhase) * 0.08;
      } else if (this.activeFlight && this.activeFlight.active && (i === this.chasingFielderIdx || i === this.supportFielderIdx)) {
        const isPrimary = i === this.chasingFielderIdx;
        // Clamp chase target inside the boundary rope so fielders sprint realistically across the turf
        const distFromCenter = Math.hypot(this.ballLandingTarget.x, this.ballLandingTarget.z / 1.12);
        const clampScale = distFromCenter > 28.0 ? 28.0 / distFromCenter : 1.0;
        const goalX = isPrimary ? this.ballLandingTarget.x * clampScale : (f.basePosition.x + this.ballLandingTarget.x * clampScale) * 0.5;
        const goalZ = isPrimary ? this.ballLandingTarget.z * clampScale : (f.basePosition.z + this.ballLandingTarget.z * clampScale) * 0.5;

        const remDist = movePlayerToward(f, goalX, goalZ, isPrimary ? 8.2 : 5.8, 10.2, 0.56, 1.12);
        // Outstretched diving/jumping catch attempt when ball nears landing point!
        if (isPrimary && ballProgress > 0.62) {
          const leap = Math.sin(Math.min(1, (ballProgress - 0.62) / 0.36) * Math.PI) * 0.62;
          f.hips.position.y = 1.12 + leap;
          f.rightShoulder.rotation.set(-2.3, 0, -0.32);
          f.leftShoulder.rotation.set(-2.3, 0, 0.32);
        } else if (remDist < 0.8) {
          f.rightShoulder.rotation.set(-1.35, 0, -0.25);
          f.leftShoulder.rotation.set(-1.35, 0, 0.25);
        }
      } else {
        const rem = movePlayerToward(f, f.basePosition.x, f.basePosition.z, 4.6, 6.2, 0.36, 1.08);
        if (rem <= 0.16) {
          f.hips.position.y = 1.08 + Math.sin(t * 2.4 + f.idlePhase) * 0.022;
          f.torso.rotation.x = THREE.MathUtils.damp(f.torso.rotation.x, 0.28, 3.5, dt);
          f.torso.rotation.z = Math.sin(t * 1.4 + f.idlePhase) * 0.04;
          f.rightShoulder.rotation.set(-0.45, 0, -0.2);
          f.leftShoulder.rotation.set(-0.45, 0, 0.2);
        }
      }
    }
  }

  private tick = (): void => {
    if (this.disposed) return;

    const dt = Math.min(0.05, this.clock.getDelta());
    this.totalTime += dt;

    // Gentle orbit mode
    if (this.cameraPreset === 'orbit') {
      this.orbitAngle += dt * 0.16;
      const r = 46;
      this.camera.position.set(
        Math.sin(this.orbitAngle) * r,
        21 + Math.sin(this.orbitAngle * 1.5) * 3,
        Math.cos(this.orbitAngle) * r
      );
      this.controls.target.set(0, 2, 0);
    } else if (this.transitioningCamera) {
      this.camera.position.x = THREE.MathUtils.damp(this.camera.position.x, this.desiredCamPos.x, 4.2, dt);
      this.camera.position.y = THREE.MathUtils.damp(this.camera.position.y, this.desiredCamPos.y, 4.2, dt);
      this.camera.position.z = THREE.MathUtils.damp(this.camera.position.z, this.desiredCamPos.z, 4.2, dt);
      this.controls.target.x = THREE.MathUtils.damp(this.controls.target.x, this.desiredCamTarget.x, 4.2, dt);
      this.controls.target.y = THREE.MathUtils.damp(this.controls.target.y, this.desiredCamTarget.y, 4.2, dt);
      this.controls.target.z = THREE.MathUtils.damp(this.controls.target.z, this.desiredCamTarget.z, 4.2, dt);

      if (this.camera.position.distanceTo(this.desiredCamPos) < 0.08) {
        this.transitioningCamera = false;
      }
    }

    // Animate cricket ball along parabolic trajectory
    let ballProgress = -1;
    if (this.activeFlight && this.activeFlight.active) {
      this.activeFlight.elapsed += dt;
      const t = Math.min(1, this.activeFlight.elapsed / this.activeFlight.duration);
      ballProgress = t;
      this.activeFlight.curve.getPointAt(t, _tmpVec);
      this.heroBall.position.copy(_tmpVec);
      this.heroBall.rotation.x += dt * 11;
      this.heroBall.rotation.z += dt * 5;

      // Ground contact shadow stays glued to turf directly below ball
      this.ballShadow.position.set(_tmpVec.x, 0.08, _tmpVec.z);
      const sScale = Math.max(0.35, 1 - _tmpVec.y * 0.045);
      this.ballShadow.scale.set(sScale, sScale, 1);

      // Trigger realistic running between wickets as soon as batter connects on 1/2/3 runs!
      if (
        this.activeFlight.outcome === 'runs' &&
        this.pendingRunsToStart > 0 &&
        !this.runningStartedForFlight &&
        t >= 0.36
      ) {
        this.runningStartedForFlight = true;
        this.beginRunningBetweenWickets(this.pendingRunsToStart);
      }

      if (this.activeFlight.outcome === 'wicket' && !this.activeFlight.stumpsTriggered && t >= 0.72) {
        this.activeFlight.stumpsTriggered = true;
        this.shatterStrikerStumps();
      }

      if (
        (this.activeFlight.outcome === 'six' || this.activeFlight.outcome === 'four') &&
        !this.activeFlight.burstTriggered &&
        t >= 0.96
      ) {
        this.activeFlight.burstTriggered = true;
        this.activeFlight.curve.getPointAt(0.98, _tmpVec2);
        this.spawnBurst(
          _tmpVec2,
          this.activeFlight.outcome === 'six' ? 0x34d399 : 0x38bdf8,
          this.activeFlight.outcome === 'six' ? 22 : 12
        );
      }

      if (t >= 1) {
        this.activeFlight.active = false;
        if (this.activeFlight.outcome === 'wicket') {
          this.scenePhase = 'wicket_celebration';
          this.ballReturnPhase = 'none';
          this.heroBall.visible = false;
          this.ballShadow.visible = false;
        } else {
          // Immediately return the ball to the keeper's gloves instead of sticking where hit!
          this.beginReturnBallToKeeper(this.activeFlight.outcome);
          if (this.runningActive) {
            // Wait until batters complete their run(s) before changing over or launching next ball
          } else if (this.pendingOverChange) {
            this.beginOverChange();
          } else {
            this.scenePhase = 'idle';
            this.idleCooldown = 1.05;
          }
        }
      }
    }

    // Animate ball throw-back arc straight into the keeper's gloves, then travel WITH the keeper
    if (this.ballReturnPhase === 'returning_to_keeper') {
      this.ballReturnElapsed += dt;
      const rt = Math.min(1, this.ballReturnElapsed / this.ballReturnDuration);
      this.getKeeperGloveWorldPos(_tmpVec2);
      _tmpVec.lerpVectors(this.ballReturnStartPos, _tmpVec2, rt);
      _tmpVec.y += Math.sin(rt * Math.PI) * this.ballReturnPeakHeight;
      this.heroBall.visible = true;
      this.ballShadow.visible = true;
      this.heroBall.position.copy(_tmpVec);
      this.heroBall.rotation.x -= dt * 12;
      this.heroBall.rotation.z += dt * 5;
      this.ballShadow.position.set(_tmpVec.x, 0.08, _tmpVec.z);
      const rScale = Math.max(0.35, 1 - _tmpVec.y * 0.045);
      this.ballShadow.scale.set(rScale, rScale, 1);

      if (rt >= 1) {
        this.ballReturnPhase = 'held_by_keeper';
      }
    } else if (this.ballReturnPhase === 'held_by_keeper') {
      // Ball stays carried directly in the keeper's gloves and moves WITH the keeper!
      this.getKeeperGloveWorldPos(_tmpVec);
      this.heroBall.visible = true;
      this.ballShadow.visible = true;
      this.heroBall.position.copy(_tmpVec);
      this.ballShadow.position.set(_tmpVec.x, 0.08, _tmpVec.z);
      this.ballShadow.scale.set(0.55, 0.55, 1);
    }

    // Advance running between wickets (multiple legs for 2 or 3 runs)
    if (this.runningActive) {
      this.runLegElapsed += dt;
      if (this.runLegElapsed >= this.runLegDuration) {
        this.runLegIndex += 1;
        this.runLegElapsed = 0;
        if (this.runLegIndex >= this.runsTotal) {
          this.finishRunningBetweenWickets();
        }
      }
    }

    // Advance match choreography state machine (pause bowling during celebrations, batter replacement, running & over swaps!)
    if (this.scenePhase === 'wicket_celebration') {
      this.wicketCelebrationTimer = Math.max(0, this.wicketCelebrationTimer - dt);
      if (this.wicketCelebrationTimer <= 0) {
        this.resetStrikerStumps();
        // After celebrating the wicket, the out batter walks off & the new batter walks in!
        this.beginBatterReplacement();
      }
    } else if (this.scenePhase === 'batter_walk') {
      this.batterWalkTimer += dt;
      const outDone =
        !this.outgoingBatter ||
        !this.outgoingBatter.root.visible ||
        Math.hypot(
          this.outgoingBatter.root.position.x - this.pavilionOutTarget.x,
          this.outgoingBatter.root.position.z - this.pavilionOutTarget.z
        ) < 0.9;
      const inDone =
        !this.incomingBatter ||
        Math.hypot(
          this.incomingBatter.root.position.x - this.strikerCreasePos.x,
          this.incomingBatter.root.position.z - this.strikerCreasePos.z
        ) < 0.45;
      if ((outDone && inDone) || this.batterWalkTimer >= 9.5) {
        this.finishBatterReplacement();
      }
    } else if (this.scenePhase === 'over_change') {
      this.overChangeTimer = Math.max(0, this.overChangeTimer - dt);
      if (this.overChangeTimer <= 0) {
        this.pendingOverChange = false;
        this.scenePhase = 'idle';
        this.idleCooldown = 1.1;
        this.heroBall.visible = true;
        this.ballShadow.visible = true;
      }
    } else if (this.scenePhase === 'idle' && !this.runningActive) {
      if (this.idleCooldown > 0) {
        this.idleCooldown -= dt;
      } else if (this.pendingBallQueue.length > 0) {
        const nextBall = this.pendingBallQueue.shift()!;
        this.launchBallVisual(nextBall);
      }
    }

    // Animate realistic cricket players (bowler, batter, chasing fielders, keeper, umpire, over-change walk)
    this.animatePlayers(dt, ballProgress);

    // Animate full 3D stadium crowd (torsos, heads with faces, hair, arms raised cheering!)
    if (this.crowdExcitement > 0.01 && this.crowdData) {
      if (this.scenePhase === 'wicket_celebration') {
        this.crowdExcitement = Math.max(this.crowdExcitement, 0.94);
      } else {
        this.crowdExcitement = Math.max(0, this.crowdExcitement - dt * 0.35);
      }
      const count = this.crowdData.torsos.count;
      const cheer = this.crowdExcitement;
      for (let i = 0; i < count; i++) {
        const bt = this.crowdData.baseTorsoMatrices[i];
        const bh = this.crowdData.baseHeadMatrices[i];
        const yaw = this.crowdData.rotations[i];
        const sinY = Math.sin(yaw);
        const cosY = Math.cos(yaw);
        const rightX = cosY;
        const rightZ = -sinY;
        const sc = this.crowdData.scales[i];
        const wave = Math.sin(this.totalTime * 11 + this.crowdData.phases[i]);
        const jump = Math.max(0, wave) * 0.44 * cheer;

        _tmpDummy.position.set(bt.x, bt.y + jump, bt.z);
        _tmpDummy.rotation.set(0, yaw, 0);
        _tmpDummy.scale.set(sc * 1.02, sc * 1.02, sc * 0.82);
        _tmpDummy.updateMatrix();
        this.crowdData.torsos.setMatrixAt(i, _tmpDummy.matrix);

        _tmpDummy.position.set(bh.x, bh.y + jump, bh.z);
        _tmpDummy.rotation.set(0, yaw - Math.PI * 0.5, 0);
        _tmpDummy.scale.set(sc * 0.94, sc * 1.05, sc * 0.96);
        _tmpDummy.updateMatrix();
        this.crowdData.heads.setMatrixAt(i, _tmpDummy.matrix);

        _tmpDummy.position.set(bh.x - sinY * 0.025 * sc, bh.y + 0.04 * sc + jump, bh.z - cosY * 0.025 * sc);
        _tmpDummy.rotation.set(-0.22, yaw, 0);
        _tmpDummy.scale.setScalar(sc);
        _tmpDummy.updateMatrix();
        this.crowdData.hairCaps.setMatrixAt(i, _tmpDummy.matrix);

        // Raise both arms overhead cheering when excited!
        const armRaise = cheer * 2.5;
        const armY = bt.y + jump + (0.04 + cheer * 0.42) * sc;
        _tmpDummy.position.set(bt.x - rightX * 0.36 * sc, armY, bt.z - rightZ * 0.36 * sc);
        _tmpDummy.rotation.set(0.25 - cheer * 0.3, yaw, 0.22 + armRaise + wave * 0.2 * cheer);
        _tmpDummy.scale.setScalar(sc);
        _tmpDummy.updateMatrix();
        this.crowdData.leftArms.setMatrixAt(i, _tmpDummy.matrix);

        _tmpDummy.position.set(bt.x + rightX * 0.36 * sc, armY, bt.z + rightZ * 0.36 * sc);
        _tmpDummy.rotation.set(0.25 - cheer * 0.3, yaw, -0.22 - armRaise - wave * 0.2 * cheer);
        _tmpDummy.scale.setScalar(sc);
        _tmpDummy.updateMatrix();
        this.crowdData.rightArms.setMatrixAt(i, _tmpDummy.matrix);
      }
      this.crowdData.torsos.instanceMatrix.needsUpdate = true;
      this.crowdData.heads.instanceMatrix.needsUpdate = true;
      this.crowdData.hairCaps.instanceMatrix.needsUpdate = true;
      this.crowdData.leftArms.instanceMatrix.needsUpdate = true;
      this.crowdData.rightArms.instanceMatrix.needsUpdate = true;
    }

    // Animate tumbling stumps & bails after a wicket
    if (this.strikerStumpsTimer > 0) {
      this.strikerStumpsTimer -= dt;
      this.strikerStumps.forEach((p) => {
        p.vel.y -= 14.5 * dt;
        p.mesh.position.addScaledVector(p.vel, dt);
        if (p.mesh.position.y < 0.09) {
          p.mesh.position.y = 0.09;
          p.vel.y *= -0.35;
          p.vel.x *= 0.65;
          p.vel.z *= 0.65;
        }
        p.mesh.rotation.x += p.angVel.x * dt;
        p.mesh.rotation.y += p.angVel.y * dt;
        p.mesh.rotation.z += p.angVel.z * dt;
      });
      if (this.strikerStumpsTimer <= 0) {
        this.resetStrikerStumps();
      }
    }

    // Animate burst particles (SIX/FOUR/WICKET sparks)
    for (let i = this.burstParticles.length - 1; i >= 0; i--) {
      const bp = this.burstParticles[i];
      bp.life += dt;
      bp.vel.y -= 9.5 * dt;
      bp.mesh.position.addScaledVector(bp.vel, dt);
      const shrink = Math.max(0.01, 1 - bp.life / bp.maxLife);
      bp.mesh.scale.setScalar(shrink);
      if (bp.life >= bp.maxLife) {
        this.scene.remove(bp.mesh);
        this.burstParticles.splice(i, 1);
      }
    }

    // Subtle LED ribbon scroll feel
    if (this.ledBoardMat.map) {
      this.ledBoardMat.map.offset.x += dt * 0.03;
    }

    this.controls.update();

    // Optional damped micro-shake on wicket shatter
    if (this.cameraShake > 0.005) {
      const ox = (Math.random() - 0.5) * this.cameraShake;
      const oy = (Math.random() - 0.5) * this.cameraShake;
      this.camera.position.x += ox;
      this.camera.position.y += oy;
      this.renderer.render(this.scene, this.camera);
      this.camera.position.x -= ox;
      this.camera.position.y -= oy;
      this.cameraShake *= Math.exp(-9 * dt);
    } else {
      this.renderer.render(this.scene, this.camera);
    }

    if (this.isSoftwareGl) {
      this.afterDraw(this.tick);
    } else {
      this.frameId = requestAnimationFrame(this.tick);
    }
  };

  public dispose(): void {
    this.disposed = true;
    cancelAnimationFrame(this.frameId);
    window.clearTimeout(this.frameId);
    this.resizeObserver.disconnect();
    this.renderer.domElement.removeEventListener('webglcontextlost', this.onContextLostBound);
    this.controls.dispose();
    this.clearWagonArcs();
    this.burstParticles.forEach((p) => this.scene.remove(p.mesh));
    this.disposableGeos.forEach((g) => g.dispose());
    this.disposableMats.forEach((m) => m.dispose());
    this.disposableTextures.forEach((t) => t.dispose());
    this.renderer.dispose();
    if (this.renderer.domElement.parentNode === this.container) {
      this.container.removeChild(this.renderer.domElement);
    }
  }
}
