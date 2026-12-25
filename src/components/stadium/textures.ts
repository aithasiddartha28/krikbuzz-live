import * as THREE from 'three';

function applyTextureQuality(
  tex: THREE.CanvasTexture,
  maxAnisotropy: number,
  isColor = true
): THREE.CanvasTexture {
  tex.colorSpace = isColor ? THREE.SRGBColorSpace : THREE.NoColorSpace;
  tex.anisotropy = Math.min(8, Math.max(1, maxAnisotropy));
  tex.needsUpdate = true;
  return tex;
}

/**
 * Generates lush oval cricket outfield grass with mowed alternating radial stripes,
 * organic grass noise, 30-yard dashed circle, and crisp white boundary ring.
 */
export function createOutfieldTexture(maxAnisotropy: number): THREE.CanvasTexture {
  const size = 1024;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;

  const cx = size / 2;
  const cy = size / 2;

  // Base deep emerald turf
  ctx.fillStyle = '#1d6f3f';
  ctx.fillRect(0, 0, size, size);

  // Concentric mowed rings
  const ringCount = 12;
  for (let i = ringCount; i >= 1; i--) {
    const r = (size * 0.49) * (i / ringCount);
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.fillStyle = i % 2 === 0 ? '#1f7a45' : '#186336';
    ctx.fill();
  }

  // Subtle longitudinal mowing stripes over the inner field
  ctx.save();
  ctx.beginPath();
  ctx.arc(cx, cy, size * 0.48, 0, Math.PI * 2);
  ctx.clip();
  const stripeW = size / 20;
  for (let x = 0; x < size; x += stripeW) {
    if (Math.floor(x / stripeW) % 2 === 0) {
      ctx.fillStyle = 'rgba(255, 255, 255, 0.045)';
      ctx.fillRect(x, 0, stripeW, size);
    }
  }

  // Subtle organic micro-grain
  for (let i = 0; i < 6500; i++) {
    const px = Math.random() * size;
    const py = Math.random() * size;
    const bright = Math.random() > 0.5;
    ctx.fillStyle = bright ? 'rgba(180,255,190,0.06)' : 'rgba(5,30,15,0.07)';
    ctx.fillRect(px, py, 2, 2);
  }
  ctx.restore();

  // 30-yard fielding circle (dashed crisp white)
  ctx.save();
  ctx.strokeStyle = 'rgba(248, 250, 248, 0.85)';
  ctx.lineWidth = 4;
  ctx.setLineDash([16, 16]);
  ctx.beginPath();
  ctx.ellipse(cx, cy, size * 0.21, size * 0.25, 0, 0, Math.PI * 2);
  ctx.stroke();
  ctx.restore();

  // Boundary rope guide line
  ctx.strokeStyle = 'rgba(248, 250, 248, 0.92)';
  ctx.lineWidth = 6;
  ctx.beginPath();
  ctx.arc(cx, cy, size * 0.435, 0, Math.PI * 2);
  ctx.stroke();

  // Subtle outer turf apron vignette
  const grad = ctx.createRadialGradient(cx, cy, size * 0.43, cx, cy, size * 0.5);
  grad.addColorStop(0, 'rgba(13, 45, 26, 0)');
  grad.addColorStop(1, 'rgba(9, 26, 16, 0.55)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);

  return applyTextureQuality(new THREE.CanvasTexture(canvas), maxAnisotropy, true);
}

/**
 * Generates authentic 22-yard cricket pitch clay surface with popping/bowling/return creases
 * and subtle wear patches around the batting creases.
 */
export function createPitchTexture(maxAnisotropy: number): THREE.CanvasTexture {
  const w = 256;
  const h = 1024;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;

  // Warm rolled clay base
  const baseGrad = ctx.createLinearGradient(0, 0, w, 0);
  baseGrad.addColorStop(0, '#c2ad82');
  baseGrad.addColorStop(0.18, '#d4c198');
  baseGrad.addColorStop(0.5, '#dbc9a3');
  baseGrad.addColorStop(0.82, '#d4c198');
  baseGrad.addColorStop(1, '#c2ad82');
  ctx.fillStyle = baseGrad;
  ctx.fillRect(0, 0, w, h);

  // Organic clay grain & grass flecks
  for (let i = 0; i < 3200; i++) {
    const px = Math.random() * w;
    const py = Math.random() * h;
    ctx.fillStyle =
      Math.random() > 0.78
        ? 'rgba(72, 118, 62, 0.14)'
        : Math.random() > 0.5
          ? 'rgba(120, 96, 58, 0.12)'
          : 'rgba(255, 245, 220, 0.12)';
    ctx.fillRect(px, py, 2 + Math.random() * 2, 2 + Math.random() * 3);
  }

  // Subtle footmark wear patches near both ends
  const drawWear = (y: number) => {
    const g = ctx.createRadialGradient(w / 2, y, 4, w / 2, y, 64);
    g.addColorStop(0, 'rgba(110, 86, 52, 0.35)');
    g.addColorStop(1, 'rgba(110, 86, 52, 0)');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.ellipse(w / 2, y, 52, 68, 0, 0, Math.PI * 2);
    ctx.fill();
  };
  drawWear(130);
  drawWear(h - 130);

  // Crisp chalk white creases at both ends
  ctx.strokeStyle = '#f8faf8';
  ctx.lineWidth = 7;

  const drawEndCreases = (bowlingY: number, poppingY: number) => {
    // Bowling crease
    ctx.beginPath();
    ctx.moveTo(28, bowlingY);
    ctx.lineTo(w - 28, bowlingY);
    ctx.stroke();

    // Popping crease
    ctx.beginPath();
    ctx.moveTo(10, poppingY);
    ctx.lineTo(w - 10, poppingY);
    ctx.stroke();

    // Return creases
    ctx.beginPath();
    ctx.moveTo(28, bowlingY);
    ctx.lineTo(28, poppingY + (poppingY > bowlingY ? -52 : 52));
    ctx.moveTo(w - 28, bowlingY);
    ctx.lineTo(w - 28, poppingY + (poppingY > bowlingY ? -52 : 52));
    ctx.stroke();
  };

  drawEndCreases(84, 152);
  drawEndCreases(h - 84, h - 152);

  return applyTextureQuality(new THREE.CanvasTexture(canvas), maxAnisotropy, true);
}

/**
 * Generates multi-block stadium crowd seating texture with concrete aisles.
 */
export function createStadiumSeatingTexture(maxAnisotropy: number): THREE.CanvasTexture {
  const w = 1024;
  const h = 256;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;

  // Dark concrete tier base
  ctx.fillStyle = '#182529';
  ctx.fillRect(0, 0, w, h);

  const sectionColors = ['#0e6b40', '#1d4f7a', '#243a42', '#9e2629', '#195c48'];
  const sections = 16;
  const sectionW = w / sections;

  for (let s = 0; s < sections; s++) {
    const sx = s * sectionW;
    const aisle = 10;
    const col = sectionColors[s % sectionColors.length];

    // Row tiers
    const rows = 14;
    const rowH = h / rows;
    for (let r = 0; r < rows; r++) {
      const ry = r * rowH;
      ctx.fillStyle = r % 2 === 0 ? col : '#122026';
      ctx.fillRect(sx + aisle / 2, ry + 2, sectionW - aisle, rowH - 4);

      // Tiny spectator dot pops for lively stadium density
      for (let p = 0; p < 16; p++) {
        if (Math.random() < 0.72) {
          const px = sx + aisle + Math.random() * (sectionW - aisle * 2);
          const py = ry + 4 + Math.random() * (rowH - 8);
          const pick = Math.random();
          ctx.fillStyle =
            pick < 0.35
              ? '#e2e8f0'
              : pick < 0.62
                ? '#34d399'
                : pick < 0.8
                  ? '#38bdf8'
                  : '#f87171';
          ctx.fillRect(px, py, 3, 4);
        }
      }
    }

    // Concrete stairwell divider
    ctx.fillStyle = '#334146';
    ctx.fillRect(sx, 0, aisle / 2, h);
    ctx.fillRect(sx + sectionW - aisle / 2, 0, aisle / 2, h);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.repeat.set(3, 1);
  return applyTextureQuality(tex, maxAnisotropy, true);
}

/**
 * Generates crisp perimeter LED advertising board texture matching brand palette.
 */
export function createLedBoardTexture(maxAnisotropy: number): THREE.CanvasTexture {
  const w = 1024;
  const h = 128;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;

  ctx.fillStyle = '#0a1619';
  ctx.fillRect(0, 0, w, h);

  const panels = [
    { bg: '#0E7C47', fg: '#FFFFFF', text: 'KRIKBUZZ LIVE' },
    { bg: '#0D1B1E', fg: '#34D399', text: 'REAL-TIME 3D' },
    { bg: '#C82829', fg: '#FFFFFF', text: 'LIVE BALL STREAM' },
    { bg: '#1D5B8E', fg: '#FFFFFF', text: 'PREDICT & WIN' },
  ];

  const pw = w / panels.length;
  ctx.font = 'bold 28px system-ui, -apple-system, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';

  panels.forEach((p, idx) => {
    ctx.fillStyle = p.bg;
    ctx.fillRect(idx * pw + 4, 8, pw - 8, h - 16);
    ctx.fillStyle = p.fg;
    ctx.fillText(p.text, idx * pw + pw / 2, h / 2);
  });

  const tex = new THREE.CanvasTexture(canvas);
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.ClampToEdgeWrapping;
  tex.repeat.set(4, 1);
  return applyTextureQuality(tex, maxAnisotropy, true);
}

/**
 * Generates stitched crimson leather texture for the 3D cricket ball.
 */
export function createCricketBallTexture(maxAnisotropy: number): THREE.CanvasTexture {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;

  ctx.fillStyle = '#b91c1c';
  ctx.fillRect(0, 0, size, size);

  // Leather grain
  for (let i = 0; i < 1200; i++) {
    ctx.fillStyle = Math.random() > 0.5 ? 'rgba(255,200,200,0.06)' : 'rgba(60,0,0,0.09)';
    ctx.fillRect(Math.random() * size, Math.random() * size, 2, 2);
  }

  // Primary white stitched seam belt across the equator
  ctx.fillStyle = '#8b1212';
  ctx.fillRect(0, size * 0.43, size, size * 0.14);

  ctx.strokeStyle = '#f8fafc';
  ctx.lineWidth = 4;
  ctx.setLineDash([8, 6]);
  [0.45, 0.48, 0.52, 0.55].forEach((frac) => {
    ctx.beginPath();
    ctx.moveTo(0, size * frac);
    ctx.lineTo(size, size * frac);
    ctx.stroke();
  });

  return applyTextureQuality(new THREE.CanvasTexture(canvas), maxAnisotropy, true);
}

/**
 * Generates a soft radial ground contact shadow texture (zero artifacts).
 */
export function createSoftShadowTexture(): THREE.CanvasTexture {
  const size = 256;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const grad = ctx.createRadialGradient(size / 2, size / 2, 8, size / 2, size / 2, size / 2);
  grad.addColorStop(0, 'rgba(0, 0, 0, 0.55)');
  grad.addColorStop(0.6, 'rgba(0, 0, 0, 0.2)');
  grad.addColorStop(1, 'rgba(0, 0, 0, 0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

/**
 * Generates realistic woven cricket jersey texture with collar piping, chest band, and squad number.
 */
export function createJerseyTexture(
  primaryHex: string,
  accentHex: string,
  numberText: string,
  maxAnisotropy: number
): THREE.CanvasTexture {
  const w = 512;
  const h = 512;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;

  // Primary kit fabric base
  ctx.fillStyle = primaryHex;
  ctx.fillRect(0, 0, w, h);

  // Subtle vertical jersey knit micro-texture
  for (let x = 0; x < w; x += 6) {
    ctx.fillStyle = x % 12 === 0 ? 'rgba(255,255,255,0.035)' : 'rgba(0,0,0,0.045)';
    ctx.fillRect(x, 0, 2, h);
  }

  // Soft shoulder & waist gradient shading for natural fabric depth
  const shade = ctx.createLinearGradient(0, 0, 0, h);
  shade.addColorStop(0, 'rgba(255,255,255,0.12)');
  shade.addColorStop(0.45, 'rgba(255,255,255,0)');
  shade.addColorStop(1, 'rgba(0,0,0,0.28)');
  ctx.fillStyle = shade;
  ctx.fillRect(0, 0, w, h);

  // Dynamic diagonal jersey stripes
  ctx.save();
  ctx.fillStyle = accentHex;
  ctx.globalAlpha = 0.24;
  ctx.beginPath();
  ctx.moveTo(0, h * 0.62);
  ctx.lineTo(w, h * 0.38);
  ctx.lineTo(w, h * 0.5);
  ctx.lineTo(0, h * 0.74);
  ctx.closePath();
  ctx.fill();
  ctx.restore();

  // Collar band
  ctx.fillStyle = accentHex;
  ctx.fillRect(0, 0, w, 28);

  // Side accent panels
  ctx.fillStyle = accentHex;
  ctx.fillRect(0, 0, 22, h);
  ctx.fillRect(w - 22, 0, 22, h);

  // Back squad number (cylinder seam wraps at u=0/1; front at u=0.5, back near u=0.25/0.75)
  ctx.fillStyle = 'rgba(255,255,255,0.92)';
  ctx.font = 'bold 120px system-ui, -apple-system, sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(numberText, w * 0.5, h * 0.44);

  // Small subtle chest crest stripe
  ctx.fillStyle = accentHex;
  ctx.fillRect(w * 0.36, h * 0.24, w * 0.28, 12);

  return applyTextureQuality(new THREE.CanvasTexture(canvas), maxAnisotropy, true);
}

/**
 * Generates high-resolution warm human facial features (skin contour, eyes, lashes, brows, nose, lips, optional beard).
 */
export function createFaceTexture(
  skinHex: string,
  hasStubble: boolean,
  maxAnisotropy: number
): THREE.CanvasTexture {
  const size = 512;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;

  ctx.fillStyle = skinHex;
  ctx.fillRect(0, 0, size, size);

  // Soft anatomical lighting contour (forehead/cheek highlights, jaw shadow)
  const faceShade = ctx.createRadialGradient(
    size * 0.5,
    size * 0.44,
    38,
    size * 0.5,
    size * 0.5,
    size * 0.48
  );
  faceShade.addColorStop(0, 'rgba(255,235,218,0.22)');
  faceShade.addColorStop(0.65, 'rgba(180,115,75,0.04)');
  faceShade.addColorStop(1, 'rgba(35,16,8,0.3)');
  ctx.fillStyle = faceShade;
  ctx.fillRect(0, 0, size, size);

  // Subtle natural cheek warmth
  [0.37, 0.63].forEach((cx) => {
    const blush = ctx.createRadialGradient(
      size * cx,
      size * 0.54,
      4,
      size * cx,
      size * 0.54,
      44
    );
    blush.addColorStop(0, 'rgba(195, 78, 66, 0.2)');
    blush.addColorStop(1, 'rgba(195, 78, 66, 0)');
    ctx.fillStyle = blush;
    ctx.fillRect(0, 0, size, size);
  });

  // Trimmed beard / athletic stubble along jaw & chin
  if (hasStubble) {
    ctx.fillStyle = 'rgba(24, 16, 13, 0.52)';
    ctx.beginPath();
    ctx.ellipse(size * 0.5, size * 0.72, 108, 68, 0, 0, Math.PI * 2);
    ctx.fill();
    // Fine beard texture strokes
    for (let i = 0; i < 420; i++) {
      const bx = size * (0.32 + Math.random() * 0.36);
      const by = size * (0.62 + Math.random() * 0.22);
      ctx.fillStyle = Math.random() > 0.5 ? 'rgba(15,10,8,0.4)' : 'rgba(65,45,35,0.25)';
      ctx.fillRect(bx, by, 2, 5);
    }
    // Mustache shadow
    ctx.fillStyle = 'rgba(22, 14, 12, 0.48)';
    ctx.beginPath();
    ctx.ellipse(size * 0.5, size * 0.605, 42, 10, 0, 0, Math.PI * 2);
    ctx.fill();
  }

  // Front face eyes centered cleanly at u=0.5
  const drawEye = (ex: number) => {
    // Upper eyelid crease shadow
    ctx.strokeStyle = 'rgba(42, 22, 14, 0.45)';
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.ellipse(ex, size * 0.435, 25, 13, 0, Math.PI * 1.1, Math.PI * 1.9);
    ctx.stroke();

    // Sclera
    ctx.fillStyle = '#f8fafc';
    ctx.beginPath();
    ctx.ellipse(ex, size * 0.445, 22, 11.5, 0, 0, Math.PI * 2);
    ctx.fill();

    // Rich iris
    ctx.fillStyle = '#2d1c14';
    ctx.beginPath();
    ctx.arc(ex, size * 0.445, 10, 0, Math.PI * 2);
    ctx.fill();

    // Pupil
    ctx.fillStyle = '#09090b';
    ctx.beginPath();
    ctx.arc(ex, size * 0.445, 5.2, 0, Math.PI * 2);
    ctx.fill();

    // Dual catchlight glints for lifelike eyes
    ctx.fillStyle = '#ffffff';
    ctx.beginPath();
    ctx.arc(ex + 3.2, size * 0.435, 2.8, 0, Math.PI * 2);
    ctx.fill();
    ctx.beginPath();
    ctx.arc(ex - 2.6, size * 0.455, 1.4, 0, Math.PI * 2);
    ctx.fill();

    // Defined upper lash line
    ctx.strokeStyle = '#18110e';
    ctx.lineWidth = 4.5;
    ctx.beginPath();
    ctx.ellipse(ex, size * 0.445, 22, 11.5, 0, Math.PI * 1.05, Math.PI * 1.95);
    ctx.stroke();

    // Natural thick eyebrow
    ctx.strokeStyle = '#1d1410';
    ctx.lineWidth = 9;
    ctx.lineCap = 'round';
    ctx.beginPath();
    ctx.moveTo(ex - 28, size * 0.39);
    ctx.quadraticCurveTo(ex, size * 0.365, ex + 28, size * 0.392);
    ctx.stroke();
  };

  drawEye(size * 0.415);
  drawEye(size * 0.585);

  // Subtle nose bridge highlights + nostrils
  ctx.fillStyle = 'rgba(255, 232, 210, 0.22)';
  ctx.beginPath();
  ctx.ellipse(size * 0.5, size * 0.495, 10, 30, 0, 0, Math.PI * 2);
  ctx.fill();

  ctx.fillStyle = 'rgba(52, 24, 14, 0.45)';
  ctx.beginPath();
  ctx.ellipse(size * 0.478, size * 0.558, 7, 4, 0, 0, Math.PI * 2);
  ctx.ellipse(size * 0.522, size * 0.558, 7, 4, 0, 0, Math.PI * 2);
  ctx.fill();

  // Natural upper & lower lips
  ctx.fillStyle = 'rgba(138, 62, 54, 0.62)';
  ctx.beginPath();
  ctx.ellipse(size * 0.5, size * 0.635, 32, 11, 0, 0, Math.PI * 2);
  ctx.fill();

  ctx.strokeStyle = 'rgba(72, 26, 22, 0.85)';
  ctx.lineWidth = 3.5;
  ctx.lineCap = 'round';
  ctx.beginPath();
  ctx.moveTo(size * 0.438, size * 0.632);
  ctx.quadraticCurveTo(size * 0.5, size * 0.648, size * 0.562, size * 0.632);
  ctx.stroke();

  return applyTextureQuality(new THREE.CanvasTexture(canvas), maxAnisotropy, true);
}

/**
 * Generates English willow cricket bat grain texture with crisp splice sticker band.
 */
export function createBatTexture(maxAnisotropy: number): THREE.CanvasTexture {
  const w = 128;
  const h = 512;
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d')!;

  ctx.fillStyle = '#e7cf9e';
  ctx.fillRect(0, 0, w, h);

  // Vertical willow wood grains
  for (let x = 0; x < w; x += 6) {
    ctx.fillStyle = x % 12 === 0 ? 'rgba(155, 118, 66, 0.22)' : 'rgba(255, 244, 214, 0.18)';
    ctx.fillRect(x, 0, 2, h);
  }

  // Sleek bat decal band across the middle sweet-spot
  ctx.fillStyle = '#0E7C47';
  ctx.fillRect(10, h * 0.24, w - 20, h * 0.22);
  ctx.fillStyle = '#ffffff';
  ctx.fillRect(18, h * 0.31, w - 36, 12);
  ctx.fillStyle = '#C82829';
  ctx.fillRect(10, h * 0.46, w - 20, 14);

  return applyTextureQuality(new THREE.CanvasTexture(canvas), maxAnisotropy, true);
}

