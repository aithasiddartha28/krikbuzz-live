import * as THREE from 'three';
import {
  createBatTexture,
  createFaceTexture,
  createJerseyTexture,
  createSoftShadowTexture,
} from './textures';

export interface ArticulatedPlayer {
  root: THREE.Group;
  hips: THREE.Group;
  torso: THREE.Group;
  head: THREE.Group;
  leftShoulder: THREE.Group;
  leftElbow: THREE.Group;
  rightShoulder: THREE.Group;
  rightElbow: THREE.Group;
  leftHip: THREE.Group;
  leftKnee: THREE.Group;
  rightHip: THREE.Group;
  rightKnee: THREE.Group;
  batGroup?: THREE.Group;
  basePosition: THREE.Vector3;
  baseYaw: number;
  idlePhase: number;
}

export type PlayerRole = 'batter' | 'nonStriker' | 'bowler' | 'keeper' | 'fielder' | 'umpire';

export interface PlayerBuildOptions {
  role: PlayerRole;
  jerseyColor: string;
  accentColor: string;
  trouserColor: number;
  helmetColor: number;
  skinColor: string;
  hairColor: number;
  hasStubble?: boolean;
  squadNumber: string;
  position: [number, number, number];
  yaw: number;
  scale?: number;
  castShadow: boolean;
  maxAniso: number;
  sharedShadowTex: THREE.CanvasTexture;
  sharedBatTex: THREE.CanvasTexture;
  disposableGeos: THREE.BufferGeometry[];
  disposableMats: THREE.Material[];
  disposableTextures: THREE.Texture[];
}

export interface CrowdInstanceData {
  torsos: THREE.InstancedMesh;
  heads: THREE.InstancedMesh;
  hairCaps: THREE.InstancedMesh;
  leftArms: THREE.InstancedMesh;
  rightArms: THREE.InstancedMesh;
  legs: THREE.InstancedMesh;
  baseTorsoMatrices: THREE.Vector3[]; // stored as base x,y,z per spectator
  baseHeadMatrices: THREE.Vector3[];
  rotations: number[];
  scales: number[];
  phases: number[];
  tierFactors: number[];
}

// Reusable scratch object to avoid allocations during crowd animations
const _dummy = new THREE.Object3D();

/**
 * Creates a tapered anatomical torso LatheGeometry so shoulders look broad and waist athletic.
 */
function createTorsoGeometry(): THREE.LatheGeometry {
  const pts = [
    new THREE.Vector2(0.01, -0.02),
    new THREE.Vector2(0.19, 0.0),
    new THREE.Vector2(0.21, 0.14),
    new THREE.Vector2(0.23, 0.34),
    new THREE.Vector2(0.29, 0.54),
    new THREE.Vector2(0.26, 0.64),
    new THREE.Vector2(0.11, 0.69),
    new THREE.Vector2(0.01, 0.7),
  ];
  return new THREE.LatheGeometry(pts, 18);
}

/**
 * Creates a realistic English willow cricket bat group (beveled blade + spine + rubber grip handle).
 */
function buildCricketBat(
  batTex: THREE.CanvasTexture,
  disposableGeos: THREE.BufferGeometry[],
  disposableMats: THREE.Material[]
): THREE.Group {
  const grp = new THREE.Group();

  const bladeShape = new THREE.Shape();
  bladeShape.moveTo(-0.072, 0);
  bladeShape.lineTo(0.072, 0);
  bladeShape.lineTo(0.072, 0.68);
  bladeShape.quadraticCurveTo(0.068, 0.74, 0.028, 0.76);
  bladeShape.lineTo(-0.028, 0.76);
  bladeShape.quadraticCurveTo(-0.068, 0.74, -0.072, 0.68);
  bladeShape.closePath();

  const bladeGeo = new THREE.ExtrudeGeometry(bladeShape, {
    depth: 0.048,
    bevelEnabled: true,
    bevelThickness: 0.012,
    bevelSize: 0.009,
    bevelSegments: 2,
  });
  bladeGeo.center();

  const willowMat = new THREE.MeshStandardMaterial({
    map: batTex,
    roughness: 0.44,
    metalness: 0.04,
  });
  const blade = new THREE.Mesh(bladeGeo, willowMat);
  blade.position.y = -0.38;
  grp.add(blade);

  // Subtle back spine ridge for silhouette depth
  const spineGeo = new THREE.BoxGeometry(0.036, 0.56, 0.034);
  const spineMat = new THREE.MeshStandardMaterial({
    color: 0xdcc089,
    roughness: 0.5,
  });
  const spine = new THREE.Mesh(spineGeo, spineMat);
  spine.position.set(0, -0.34, -0.032);
  grp.add(spine);

  // Rubber-wrapped handle
  const handleGeo = new THREE.CylinderGeometry(0.024, 0.027, 0.34, 10);
  const gripMat = new THREE.MeshStandardMaterial({
    color: 0x182226,
    roughness: 0.78,
    metalness: 0.06,
  });
  const handle = new THREE.Mesh(handleGeo, gripMat);
  handle.position.y = 0.16;
  grp.add(handle);

  // Emerald grip band near top
  const bandGeo = new THREE.CylinderGeometry(0.026, 0.026, 0.08, 10);
  const bandMat = new THREE.MeshStandardMaterial({ color: 0x10b981, roughness: 0.62 });
  const band = new THREE.Mesh(bandGeo, bandMat);
  band.position.y = 0.28;
  grp.add(band);

  // Pivot sits naturally in hands near middle of handle
  grp.children.forEach((c) => {
    c.position.y -= 0.12;
  });

  disposableGeos.push(bladeGeo, spineGeo, handleGeo, bandGeo);
  disposableMats.push(willowMat, spineMat, gripMat, bandMat);
  return grp;
}

/**
 * Builds a composite realistic articulated cricketer or umpire grounded cleanly at y=0.
 */
export function buildArticulatedPlayer(opts: PlayerBuildOptions): ArticulatedPlayer {
  const {
    role,
    jerseyColor,
    accentColor,
    trouserColor,
    helmetColor,
    skinColor,
    hairColor,
    hasStubble = false,
    squadNumber,
    position,
    yaw,
    scale = 1.08,
    castShadow,
    maxAniso,
    sharedShadowTex,
    sharedBatTex,
    disposableGeos,
    disposableMats,
    disposableTextures,
  } = opts;

  const isUmpire = role === 'umpire';
  const hasHelmet = role === 'batter' || role === 'nonStriker' || role === 'keeper';
  const hasPads = role === 'batter' || role === 'nonStriker' || role === 'keeper';
  const hasGloves = role === 'batter' || role === 'nonStriker' || role === 'keeper';
  const hasBat = role === 'batter' || role === 'nonStriker';

  const root = new THREE.Group();
  root.position.set(position[0], position[1], position[2]);
  root.rotation.y = yaw;
  root.scale.setScalar(scale);

  // Materials with realistic roughness separation
  const jerseyTex = createJerseyTexture(
    isUmpire ? '#f8fafc' : jerseyColor,
    isUmpire ? '#1e293b' : accentColor,
    isUmpire ? '' : squadNumber,
    maxAniso
  );
  disposableTextures.push(jerseyTex);

  const faceTex = createFaceTexture(skinColor, hasStubble, maxAniso);
  disposableTextures.push(faceTex);

  const jerseyMat = new THREE.MeshStandardMaterial({
    map: jerseyTex,
    roughness: 0.72,
    metalness: 0.04,
  });
  const trouserMat = new THREE.MeshStandardMaterial({
    color: isUmpire ? 0x1e293b : trouserColor,
    roughness: 0.78,
    metalness: 0.02,
  });
  const skinMat = new THREE.MeshStandardMaterial({
    color: skinColor,
    roughness: 0.56,
    metalness: 0.02,
  });
  const faceMat = new THREE.MeshStandardMaterial({
    map: faceTex,
    roughness: 0.54,
    metalness: 0.02,
  });
  const hairMat = new THREE.MeshStandardMaterial({
    color: hairColor,
    roughness: 0.85,
  });
  const shoeMat = new THREE.MeshStandardMaterial({
    color: isUmpire ? 0x111827 : 0xf1f5f9,
    roughness: 0.42,
    metalness: 0.1,
  });
  const shoeSoleMat = new THREE.MeshStandardMaterial({
    color: 0x0f172a,
    roughness: 0.86,
  });
  const padMat = new THREE.MeshStandardMaterial({
    color: 0xf8fafc,
    roughness: 0.36,
    metalness: 0.06,
  });
  const strapMat = new THREE.MeshStandardMaterial({
    color: 0x334155,
    roughness: 0.7,
  });
  const gloveMat = new THREE.MeshStandardMaterial({
    color: role === 'keeper' ? 0xe2e8f0 : 0xffffff,
    roughness: 0.48,
    metalness: 0.05,
  });
  const helmetMat = new THREE.MeshPhysicalMaterial({
    color: helmetColor,
    roughness: 0.22,
    metalness: 0.18,
    clearcoat: 0.9,
    clearcoatRoughness: 0.18,
  });
  const steelMat = new THREE.MeshStandardMaterial({
    color: 0x94a3b8,
    roughness: 0.26,
    metalness: 0.88,
  });

  disposableMats.push(
    jerseyMat,
    trouserMat,
    skinMat,
    faceMat,
    hairMat,
    shoeMat,
    shoeSoleMat,
    padMat,
    strapMat,
    gloveMat,
    helmetMat,
    steelMat
  );

  // Soft ground contact shadow right under boots
  const shadowGeo = new THREE.PlaneGeometry(1.3, 1.3);
  shadowGeo.rotateX(-Math.PI / 2);
  const shadowMat = new THREE.MeshBasicMaterial({
    map: sharedShadowTex,
    transparent: true,
    depthWrite: false,
    opacity: 0.48,
  });
  const contactShadow = new THREE.Mesh(shadowGeo, shadowMat);
  contactShadow.position.y = 0.02;
  root.add(contactShadow);
  disposableGeos.push(shadowGeo);
  disposableMats.push(shadowMat);

  // Shared limb geometries
  const thighGeo = new THREE.CapsuleGeometry(0.118, 0.42, 6, 12);
  const calfGeo = new THREE.CapsuleGeometry(0.095, 0.4, 6, 12);
  const shoeUpperGeo = new THREE.BoxGeometry(0.17, 0.1, 0.31);
  const shoeSoleGeo = new THREE.BoxGeometry(0.18, 0.036, 0.33);
  const padGeo = new THREE.CylinderGeometry(0.115, 0.1, 0.68, 12, 1, false, -Math.PI * 0.55, Math.PI * 1.1);
  const kneeRollGeo = new THREE.CylinderGeometry(0.125, 0.125, 0.12, 12, 1, false, -Math.PI * 0.5, Math.PI);
  const strapGeo = new THREE.BoxGeometry(0.19, 0.032, 0.18);
  const upperArmGeo = new THREE.CapsuleGeometry(0.072, 0.25, 6, 10);
  const sleeveGeo = new THREE.CylinderGeometry(0.088, 0.08, 0.2, 10);
  const forearmGeo = new THREE.CapsuleGeometry(0.058, 0.24, 6, 10);
  const handGeo = new THREE.SphereGeometry(role === 'keeper' ? 0.092 : 0.068, 10, 10);
  const torsoGeo = createTorsoGeometry();
  const pelvisGeo = new THREE.CylinderGeometry(0.2, 0.185, 0.22, 14);
  const neckGeo = new THREE.CylinderGeometry(0.078, 0.09, 0.15, 10);
  const headGeo = new THREE.SphereGeometry(0.185, 18, 16);
  const noseGeo = new THREE.ConeGeometry(0.028, 0.07, 6);
  const earGeo = new THREE.SphereGeometry(0.036, 8, 8);

  disposableGeos.push(
    thighGeo,
    calfGeo,
    shoeUpperGeo,
    shoeSoleGeo,
    padGeo,
    kneeRollGeo,
    strapGeo,
    upperArmGeo,
    sleeveGeo,
    forearmGeo,
    handGeo,
    torsoGeo,
    pelvisGeo,
    neckGeo,
    headGeo,
    noseGeo,
    earGeo
  );

  // Hips pivot at realistic center height (~1.16m above ground)
  const hips = new THREE.Group();
  hips.position.y = 1.16;
  root.add(hips);

  const pelvis = new THREE.Mesh(pelvisGeo, trouserMat);
  pelvis.castShadow = castShadow;
  hips.add(pelvis);

  // Helper for left/right leg rig
  const buildLeg = (side: -1 | 1) => {
    const hip = new THREE.Group();
    hip.position.set(side * 0.145, -0.05, 0);
    hips.add(hip);

    const thigh = new THREE.Mesh(thighGeo, trouserMat);
    thigh.position.y = -0.27;
    thigh.castShadow = castShadow;
    hip.add(thigh);

    const knee = new THREE.Group();
    knee.position.y = -0.54;
    hip.add(knee);

    const calf = new THREE.Mesh(calfGeo, trouserMat);
    calf.position.y = -0.26;
    calf.castShadow = castShadow;
    knee.add(calf);

    // Molded cricket batting/keeping pads
    if (hasPads) {
      const pad = new THREE.Mesh(padGeo, padMat);
      pad.position.set(0, -0.22, 0.065);
      pad.rotation.y = Math.PI * 0.5;
      pad.castShadow = castShadow;
      knee.add(pad);

      const roll = new THREE.Mesh(kneeRollGeo, padMat);
      roll.position.set(0, 0.01, 0.08);
      roll.rotation.y = Math.PI * 0.5;
      knee.add(roll);

      [-0.08, -0.34].forEach((sy) => {
        const strap = new THREE.Mesh(strapGeo, strapMat);
        strap.position.set(0, sy, -0.015);
        knee.add(strap);
      });
    }

    // Athletic cricket boot seated cleanly on ground
    const boot = new THREE.Group();
    boot.position.set(0, -0.52, 0.055);
    const upper = new THREE.Mesh(shoeUpperGeo, shoeMat);
    upper.position.y = 0.04;
    upper.castShadow = castShadow;
    const sole = new THREE.Mesh(shoeSoleGeo, shoeSoleMat);
    sole.position.y = -0.01;
    boot.add(upper, sole);
    knee.add(boot);

    return { hip, knee };
  };

  const leftLeg = buildLeg(-1);
  const rightLeg = buildLeg(1);

  // Torso group
  const torso = new THREE.Group();
  torso.position.y = 0.08;
  hips.add(torso);

  const chestMesh = new THREE.Mesh(torsoGeo, jerseyMat);
  chestMesh.rotation.y = Math.PI * 0.5; // aligns squad number on back / collar cleanly
  chestMesh.scale.set(1.02, 1.04, 0.78);
  chestMesh.castShadow = castShadow;
  torso.add(chestMesh);

  // Coat skirt for umpire
  if (isUmpire) {
    const skirtGeo = new THREE.CylinderGeometry(0.22, 0.25, 0.42, 16);
    const skirt = new THREE.Mesh(skirtGeo, jerseyMat);
    skirt.position.y = -0.1;
    skirt.castShadow = castShadow;
    torso.add(skirt);
    disposableGeos.push(skirtGeo);
  }

  // Helper for articulated arms
  const buildArm = (side: -1 | 1) => {
    const shoulder = new THREE.Group();
    shoulder.position.set(side * 0.295, 0.56, 0);
    torso.add(shoulder);

    const sleeve = new THREE.Mesh(sleeveGeo, jerseyMat);
    sleeve.position.y = -0.08;
    sleeve.castShadow = castShadow;
    shoulder.add(sleeve);

    const upperArm = new THREE.Mesh(upperArmGeo, isUmpire ? jerseyMat : skinMat);
    upperArm.position.y = -0.2;
    upperArm.castShadow = castShadow;
    shoulder.add(upperArm);

    const elbow = new THREE.Group();
    elbow.position.y = -0.35;
    shoulder.add(elbow);

    const forearm = new THREE.Mesh(forearmGeo, isUmpire ? jerseyMat : skinMat);
    forearm.position.y = -0.16;
    forearm.castShadow = castShadow;
    elbow.add(forearm);

    const hand = new THREE.Mesh(handGeo, hasGloves ? gloveMat : skinMat);
    hand.position.y = -0.32;
    elbow.add(hand);

    return { shoulder, elbow };
  };

  const leftArm = buildArm(-1);
  const rightArm = buildArm(1);

  // Optional English willow bat mounted cleanly into striker/non-striker's right hand
  let batGroup: THREE.Group | undefined;
  if (hasBat) {
    batGroup = buildCricketBat(sharedBatTex, disposableGeos, disposableMats);
    batGroup.position.set(0, -0.3, 0.04);
    rightArm.elbow.add(batGroup);
  }

  // Neck + Sculpted Head
  const head = new THREE.Group();
  head.position.set(0, 0.72, 0);
  torso.add(head);

  const neck = new THREE.Mesh(neckGeo, skinMat);
  neck.position.y = 0.04;
  head.add(neck);

  const skull = new THREE.Mesh(headGeo, faceMat);
  skull.position.y = 0.21;
  skull.scale.set(0.92, 1.06, 0.96);
  skull.rotation.y = -Math.PI * 0.5; // rotates canvas face u=0.5 directly forward (+Z)
  skull.castShadow = castShadow;
  head.add(skull);

  // Real 3D eyes (sclera + glossy dark iris + specular glint) so faces catch stadium lights
  const eyeWhiteGeo = new THREE.SphereGeometry(0.028, 10, 8);
  const irisGeo = new THREE.SphereGeometry(0.015, 8, 8);
  const eyeWhiteMat = new THREE.MeshStandardMaterial({ color: 0xf8fafc, roughness: 0.2, metalness: 0.04 });
  const irisMat = new THREE.MeshPhysicalMaterial({ color: 0x1c120d, roughness: 0.08, clearcoat: 1.0 });
  const browGeo = new THREE.BoxGeometry(0.056, 0.013, 0.02);
  const lipGeo = new THREE.BoxGeometry(0.068, 0.015, 0.024);
  const lipMat = new THREE.MeshStandardMaterial({ color: 0x9e5148, roughness: 0.45 });
  const noseTipGeo = new THREE.SphereGeometry(0.022, 8, 8);

  [-0.062, 0.062].forEach((ex) => {
    const ew = new THREE.Mesh(eyeWhiteGeo, eyeWhiteMat);
    ew.position.set(ex, 0.232, 0.155);
    ew.scale.set(1.15, 0.72, 0.6);
    head.add(ew);

    const ir = new THREE.Mesh(irisGeo, irisMat);
    ir.position.set(ex, 0.232, 0.168);
    ir.scale.set(0.9, 0.95, 0.55);
    head.add(ir);

    const brow = new THREE.Mesh(browGeo, hairMat);
    brow.position.set(ex, 0.264, 0.152);
    brow.rotation.z = ex < 0 ? 0.08 : -0.08;
    head.add(brow);
  });

  // Sculpted 3D nose bridge + tip + ears + lips
  const nose = new THREE.Mesh(noseGeo, skinMat);
  nose.position.set(0, 0.205, 0.184);
  nose.rotation.x = Math.PI * 0.42;
  head.add(nose);

  const noseTip = new THREE.Mesh(noseTipGeo, skinMat);
  noseTip.position.set(0, 0.186, 0.194);
  noseTip.scale.set(1.1, 0.8, 0.85);
  head.add(noseTip);

  const lips = new THREE.Mesh(lipGeo, lipMat);
  lips.position.set(0, 0.146, 0.168);
  head.add(lips);

  if (hasStubble) {
    const beardGeo = new THREE.SphereGeometry(0.165, 14, 10, 0, Math.PI * 2, Math.PI * 0.58, Math.PI * 0.36);
    const beard = new THREE.Mesh(beardGeo, hairMat);
    beard.position.set(0, 0.195, 0.014);
    beard.scale.set(0.94, 1.0, 0.98);
    head.add(beard);
    disposableGeos.push(beardGeo);
  }

  [-0.17, 0.17].forEach((ex) => {
    const ear = new THREE.Mesh(earGeo, skinMat);
    ear.position.set(ex, 0.205, -0.01);
    ear.scale.set(0.55, 1.0, 0.85);
    head.add(ear);
  });

  disposableGeos.push(eyeWhiteGeo, irisGeo, browGeo, lipGeo, noseTipGeo);
  disposableMats.push(eyeWhiteMat, irisMat, lipMat);

  // Headgear: Open-Face Cricket Helmet w/ Lower Grille, Wide Umpire Sun Hat, or Team Cap
  if (hasHelmet) {
    const domeGeo = new THREE.SphereGeometry(0.208, 18, 12, 0, Math.PI * 2, 0, Math.PI * 0.49);
    const dome = new THREE.Mesh(domeGeo, helmetMat);
    dome.position.set(0, 0.242, -0.024);
    dome.rotation.x = -0.22;
    dome.castShadow = castShadow;
    head.add(dome);

    // High front visor peak above eyebrows so face stays fully visible
    const visorGeo = new THREE.CylinderGeometry(0.214, 0.214, 0.022, 16, 1, false, -Math.PI * 0.34, Math.PI * 0.68);
    const visor = new THREE.Mesh(visorGeo, helmetMat);
    visor.position.set(0, 0.302, 0.055);
    visor.rotation.x = 0.22;
    head.add(visor);

    // Ear/cheek protective side guards
    const guardGeo = new THREE.BoxGeometry(0.032, 0.12, 0.13);
    [-0.184, 0.184].forEach((gx) => {
      const g = new THREE.Mesh(guardGeo, helmetMat);
      g.position.set(gx, 0.155, -0.005);
      head.add(g);
    });

    // Sleek lower steel chin/jaw grille bars (kept below eyes!)
    const barGeo = new THREE.TorusGeometry(0.182, 0.0055, 6, 18, Math.PI * 0.8);
    [0.122, 0.162].forEach((by) => {
      const bar = new THREE.Mesh(barGeo, steelMat);
      bar.position.set(0, by, 0.058);
      bar.rotation.set(Math.PI * 0.5, 0, -Math.PI * 0.4 + Math.PI * 0.5);
      head.add(bar);
    });

    disposableGeos.push(domeGeo, visorGeo, guardGeo, barGeo);
  } else if (isUmpire) {
    // Classic wide-brimmed white sun hat perched clearly above brow
    const brimGeo = new THREE.CylinderGeometry(0.32, 0.35, 0.022, 22);
    const hatMat = new THREE.MeshStandardMaterial({ color: 0xf8fafc, roughness: 0.72 });
    const bandMat = new THREE.MeshStandardMaterial({ color: 0x0f172a, roughness: 0.6 });
    const brim = new THREE.Mesh(brimGeo, hatMat);
    brim.position.set(0, 0.328, -0.01);
    brim.castShadow = castShadow;
    const crownGeo = new THREE.CylinderGeometry(0.16, 0.19, 0.13, 18);
    const crown = new THREE.Mesh(crownGeo, hatMat);
    crown.position.set(0, 0.388, -0.01);
    const bandGeo = new THREE.CylinderGeometry(0.188, 0.193, 0.028, 18);
    const band = new THREE.Mesh(bandGeo, bandMat);
    band.position.set(0, 0.342, -0.01);
    head.add(brim, crown, band);
    disposableGeos.push(brimGeo, crownGeo, bandGeo);
    disposableMats.push(hatMat, bandMat);
  } else {
    // Styled hair framing temples/back + sporty cap perched above eyebrows
    const hairGeo = new THREE.SphereGeometry(0.186, 14, 10, 0, Math.PI * 2, 0, Math.PI * 0.48);
    const hair = new THREE.Mesh(hairGeo, hairMat);
    hair.position.set(0, 0.242, -0.032);
    hair.rotation.x = -0.35;
    head.add(hair);

    const capDomeGeo = new THREE.SphereGeometry(0.198, 16, 10, 0, Math.PI * 2, 0, Math.PI * 0.44);
    const capDome = new THREE.Mesh(capDomeGeo, helmetMat);
    capDome.position.set(0, 0.268, -0.015);
    capDome.rotation.x = -0.14;
    capDome.castShadow = castShadow;
    head.add(capDome);

    const capBillGeo = new THREE.CylinderGeometry(0.195, 0.215, 0.018, 14, 1, false, -Math.PI * 0.3, Math.PI * 0.6);
    const capBill = new THREE.Mesh(capBillGeo, helmetMat);
    capBill.position.set(0, 0.312, 0.088);
    capBill.rotation.x = 0.05;
    head.add(capBill);
    disposableGeos.push(hairGeo, capDomeGeo, capBillGeo);
  }

  return {
    root,
    hips,
    torso,
    head,
    leftShoulder: leftArm.shoulder,
    leftElbow: leftArm.elbow,
    rightShoulder: rightArm.shoulder,
    rightElbow: rightArm.elbow,
    leftHip: leftLeg.hip,
    leftKnee: leftLeg.knee,
    rightHip: rightLeg.hip,
    rightKnee: rightLeg.knee,
    batGroup,
    basePosition: new THREE.Vector3(position[0], position[1], position[2]),
    baseYaw: yaw,
    idlePhase: Math.random() * Math.PI * 2,
  };
}

/**
 * Sets realistic default cricket postures for each role on the pitch/field.
 */
export function applyRoleRestPose(p: ArticulatedPlayer, role: PlayerRole): void {
  if (role === 'batter') {
    // Classic side-on athletic batting stance ready to pull/drive
    p.hips.position.y = 1.07;
    p.torso.rotation.set(0.26, -0.35, 0.06);
    p.head.rotation.set(-0.16, 0.45, 0);
    p.leftHip.rotation.set(-0.32, 0.12, -0.1);
    p.leftKnee.rotation.set(0.38, 0, 0);
    p.rightHip.rotation.set(-0.24, -0.12, 0.1);
    p.rightKnee.rotation.set(0.32, 0, 0);
    p.leftShoulder.rotation.set(-0.85, 0.35, 0.28);
    p.leftElbow.rotation.set(-0.7, 0, 0);
    p.rightShoulder.rotation.set(-0.68, -0.25, -0.2);
    p.rightElbow.rotation.set(-0.92, 0, 0);
    if (p.batGroup) {
      p.batGroup.rotation.set(0.35, 0.22, -0.18);
    }
  } else if (role === 'nonStriker') {
    p.hips.position.y = 1.14;
    p.torso.rotation.set(0.14, 0, 0);
    p.leftHip.rotation.set(-0.14, 0, -0.06);
    p.leftKnee.rotation.set(0.18, 0, 0);
    p.rightHip.rotation.set(0.08, 0, 0.06);
    p.rightKnee.rotation.set(0.1, 0, 0);
    p.leftShoulder.rotation.set(-0.28, 0.1, 0.16);
    p.leftElbow.rotation.set(-0.4, 0, 0);
    p.rightShoulder.rotation.set(-0.32, -0.1, -0.14);
    p.rightElbow.rotation.set(-0.65, 0, 0);
    if (p.batGroup) {
      p.batGroup.rotation.set(0.42, 0, 0.05);
    }
  } else if (role === 'keeper') {
    // Low coiled wicketkeeper crouch
    p.hips.position.y = 0.84;
    p.torso.rotation.set(0.55, 0, 0);
    p.head.rotation.set(-0.45, 0, 0);
    p.leftHip.rotation.set(-0.95, 0, -0.2);
    p.leftKnee.rotation.set(1.25, 0, 0);
    p.rightHip.rotation.set(-0.95, 0, 0.2);
    p.rightKnee.rotation.set(1.25, 0, 0);
    p.leftShoulder.rotation.set(-0.65, 0.25, 0.25);
    p.leftElbow.rotation.set(-0.9, 0, 0);
    p.rightShoulder.rotation.set(-0.65, -0.25, -0.25);
    p.rightElbow.rotation.set(-0.9, 0, 0);
  } else if (role === 'bowler') {
    p.hips.position.y = 1.16;
    p.torso.rotation.set(0.16, 0.22, 0);
    p.leftShoulder.rotation.set(-0.6, 0.1, 0.18);
    p.leftElbow.rotation.set(-0.7, 0, 0);
    p.rightShoulder.rotation.set(-0.45, 0, -0.2);
    p.rightElbow.rotation.set(-0.8, 0, 0);
  } else if (role === 'fielder') {
    // Athletic ready crouch
    p.hips.position.y = 1.08;
    p.torso.rotation.set(0.28, 0, 0);
    p.head.rotation.set(-0.22, 0, 0);
    p.leftHip.rotation.set(-0.34, 0, -0.14);
    p.leftKnee.rotation.set(0.42, 0, 0);
    p.rightHip.rotation.set(-0.34, 0, 0.14);
    p.rightKnee.rotation.set(0.42, 0, 0);
    p.leftShoulder.rotation.set(-0.45, 0, 0.2);
    p.leftElbow.rotation.set(-0.65, 0, 0);
    p.rightShoulder.rotation.set(-0.45, 0, -0.2);
    p.rightElbow.rotation.set(-0.65, 0, 0);
  } else if (role === 'umpire') {
    // Calm upright standing umpire posture
    p.hips.position.y = 1.16;
    p.torso.rotation.set(0, 0, 0);
    p.leftShoulder.rotation.set(0.08, 0, 0.1);
    p.leftElbow.rotation.set(-0.25, 0, 0);
    p.rightShoulder.rotation.set(0.08, 0, -0.1);
    p.rightElbow.rotation.set(-0.25, 0, 0);
  }
}

/**
 * Generates ~1,200 realistic 3D seated people (faces, hair, torsos, arms, seated legs) across both seating tiers via InstancedMesh.
 */
export function buildStadiumCrowd(
  scene: THREE.Scene,
  maxAniso: number,
  disposableGeos: THREE.BufferGeometry[],
  disposableMats: THREE.Material[],
  disposableTextures: THREE.Texture[]
): CrowdInstanceData {
  const totalSeats = 1220;

  const torsoGeo = new THREE.CapsuleGeometry(0.3, 0.52, 4, 8);
  const headGeo = new THREE.SphereGeometry(0.24, 10, 9);
  const hairGeo = new THREE.SphereGeometry(0.248, 8, 6, 0, Math.PI * 2, 0, Math.PI * 0.52);
  const armGeo = new THREE.CapsuleGeometry(0.088, 0.42, 4, 6);
  const legsGeo = new THREE.BoxGeometry(0.56, 0.42, 0.46);

  // Use a light neutral face canvas so per-instance skin colors blend cleanly while keeping crisp eyes/brows/mouth
  const crowdFaceTex = createFaceTexture('#f2dec9', false, maxAniso);
  disposableTextures.push(crowdFaceTex);

  const torsoMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    roughness: 0.78,
    metalness: 0.04,
  });
  const headMat = new THREE.MeshStandardMaterial({
    map: crowdFaceTex,
    color: 0xffffff,
    roughness: 0.62,
    metalness: 0.02,
  });
  const hairMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    roughness: 0.85,
  });
  const armMat = new THREE.MeshStandardMaterial({
    color: 0xffffff,
    roughness: 0.72,
  });
  const legsMat = new THREE.MeshStandardMaterial({
    color: 0x1e293b,
    roughness: 0.86,
  });

  const torsos = new THREE.InstancedMesh(torsoGeo, torsoMat, totalSeats);
  const heads = new THREE.InstancedMesh(headGeo, headMat, totalSeats);
  const hairCaps = new THREE.InstancedMesh(hairGeo, hairMat, totalSeats);
  const leftArms = new THREE.InstancedMesh(armGeo, armMat, totalSeats);
  const rightArms = new THREE.InstancedMesh(armGeo, armMat, totalSeats);
  const legs = new THREE.InstancedMesh(legsGeo, legsMat, totalSeats);

  const shirtPalette = [
    new THREE.Color(0x1d4ed8), // team blue
    new THREE.Color(0x10b981), // stadium emerald
    new THREE.Color(0xe2e8f0), // crisp white
    new THREE.Color(0x0ea5e9), // sky blue
    new THREE.Color(0xef4444), // crimson
    new THREE.Color(0xf59e0b), // amber gold
    new THREE.Color(0x1e3a8a), // deep navy
  ];
  const skinPalette = [
    new THREE.Color(0xd29c6e),
    new THREE.Color(0xe5b892),
    new THREE.Color(0xc48b60),
    new THREE.Color(0xf0cba8),
    new THREE.Color(0xa67048),
  ];
  const hairPalette = [
    new THREE.Color(0x1a1412),
    new THREE.Color(0x36241a),
    new THREE.Color(0x523926),
    new THREE.Color(0x1e293b), // dark cap
    new THREE.Color(0x0e7c47), // emerald fan cap
    new THREE.Color(0x1d4ed8), // blue fan cap
  ];

  const baseTorsoMatrices: THREE.Vector3[] = [];
  const baseHeadMatrices: THREE.Vector3[] = [];
  const rotations: number[] = [];
  const scales: number[] = [];
  const phases: number[] = [];
  const tierFactors: number[] = [];

  let idx = 0;
  const placeRing = (
    tierFactor: number,
    rowCount: number,
    rStart: number,
    rEnd: number,
    yStart: number,
    yEnd: number,
    seatsPerRow: number
  ) => {
    for (let r = 0; r < rowCount; r++) {
      const f = r / Math.max(1, rowCount - 1);
      const radius = THREE.MathUtils.lerp(rStart, rEnd, f);
      const y = THREE.MathUtils.lerp(yStart, yEnd, f);

      for (let s = 0; s < seatsPerRow && idx < totalSeats; s++) {
        // Leave occasional stairways empty for authentic stadium aisle blocks
        if (s % 14 === 0) continue;

        const angle = (s / seatsPerRow) * Math.PI * 2 + (r % 2) * 0.025;
        const x = Math.cos(angle) * radius;
        const z = Math.sin(angle) * radius * 1.12;
        const sc = 0.88 + Math.random() * 0.24;

        // Face center pitch
        const yaw = Math.atan2(-x, -z);
        const sinY = Math.sin(yaw);
        const cosY = Math.cos(yaw);
        const rightX = cosY;
        const rightZ = -sinY;

        const shirtCol = shirtPalette[Math.floor(Math.random() * shirtPalette.length)];
        const skinCol = skinPalette[Math.floor(Math.random() * skinPalette.length)];
        const hairCol = hairPalette[Math.floor(Math.random() * hairPalette.length)];

        baseTorsoMatrices.push(new THREE.Vector3(x, y, z));
        baseHeadMatrices.push(new THREE.Vector3(x, y + 0.64 * sc, z));
        rotations.push(yaw);
        scales.push(sc);
        phases.push(Math.random() * Math.PI * 2);
        tierFactors.push(tierFactor);

        // Seated legs resting slightly forward
        _dummy.position.set(x + sinY * 0.2 * sc, y - 0.34 * sc, z + cosY * 0.2 * sc);
        _dummy.rotation.set(0, yaw, 0);
        _dummy.scale.set(sc, sc, sc);
        _dummy.updateMatrix();
        legs.setMatrixAt(idx, _dummy.matrix);

        // Torso
        _dummy.position.set(x, y, z);
        _dummy.rotation.set(0, yaw, 0);
        _dummy.scale.set(sc * 1.02, sc * 1.02, sc * 0.82);
        _dummy.updateMatrix();
        torsos.setMatrixAt(idx, _dummy.matrix);
        torsos.setColorAt(idx, shirtCol);

        // Arms (tucked comfortably down at rest)
        _dummy.position.set(x - rightX * 0.36 * sc, y + 0.04 * sc, z - rightZ * 0.36 * sc);
        _dummy.rotation.set(0.25, yaw, 0.22);
        _dummy.scale.setScalar(sc);
        _dummy.updateMatrix();
        leftArms.setMatrixAt(idx, _dummy.matrix);
        leftArms.setColorAt(idx, shirtCol);

        _dummy.position.set(x + rightX * 0.36 * sc, y + 0.04 * sc, z + rightZ * 0.36 * sc);
        _dummy.rotation.set(0.25, yaw, -0.22);
        _dummy.scale.setScalar(sc);
        _dummy.updateMatrix();
        rightArms.setMatrixAt(idx, _dummy.matrix);
        rightArms.setColorAt(idx, shirtCol);

        // Head with painted face turned strictly toward the center pitch (u=0.5 -> +Z after -PI/2)
        _dummy.position.set(x, y + 0.64 * sc, z);
        _dummy.rotation.set(0, yaw - Math.PI * 0.5, 0);
        _dummy.scale.set(sc * 0.94, sc * 1.05, sc * 0.96);
        _dummy.updateMatrix();
        heads.setMatrixAt(idx, _dummy.matrix);
        heads.setColorAt(idx, skinCol);

        // Hair/fan cap tilted back slightly so painted faces stay unobstructed
        _dummy.position.set(x - sinY * 0.025 * sc, y + 0.68 * sc, z - cosY * 0.025 * sc);
        _dummy.rotation.set(-0.22, yaw, 0);
        _dummy.scale.setScalar(sc);
        _dummy.updateMatrix();
        hairCaps.setMatrixAt(idx, _dummy.matrix);
        hairCaps.setColorAt(idx, hairCol);

        idx++;
      }
    }
  };

  // Lower seating bowl (closer to field so spectator faces & bodies read sharply!)
  placeRing(0, 6, 33.9, 38.6, 2.0, 6.2, 108);
  // Upper grandstand bowl
  placeRing(1, 5, 40.6, 43.7, 8.7, 12.6, 120);

  const meshes = [torsos, heads, hairCaps, leftArms, rightArms, legs];
  meshes.forEach((m) => {
    m.count = idx;
    m.instanceMatrix.needsUpdate = true;
    if (m.instanceColor) m.instanceColor.needsUpdate = true;
    m.computeBoundingSphere();
    scene.add(m);
  });

  disposableGeos.push(torsoGeo, headGeo, hairGeo, armGeo, legsGeo);
  disposableMats.push(torsoMat, headMat, hairMat, armMat, legsMat);

  return {
    torsos,
    heads,
    hairCaps,
    leftArms,
    rightArms,
    legs,
    baseTorsoMatrices,
    baseHeadMatrices,
    rotations,
    scales,
    phases,
    tierFactors,
  };
}

export { createSoftShadowTexture, createBatTexture };
