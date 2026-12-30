import * as THREE from 'three';
import { Ps4Game } from '../types/ps4';
import { formatBytes } from './ps4Parser';

export function resolveRenderableCoverUrl(rawUrl: string): string {
  const trimmed = (rawUrl || '').trim();
  if (!trimmed) return '';
  if (
    trimmed.startsWith('data:') ||
    trimmed.startsWith('blob:') ||
    trimmed.startsWith('/')
  ) {
    return trimmed;
  }
  if (/^https:\/\//i.test(trimmed)) {
    return `/api/ps4/cover-proxy?url=${encodeURIComponent(trimmed)}`;
  }
  return trimmed;
}

export function readAndResizeCoverFile(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    if (file.size > 15 * 1024 * 1024) {
      reject(new Error('Bilddatei ist größer als 15 MB.'));
      return;
    }

    const objectUrl = URL.createObjectURL(file);
    const img = new Image();
    img.onload = () => {
      try {
        const targetW = 520;
        const aspect = img.naturalHeight / Math.max(1, img.naturalWidth);
        const targetH = Math.max(200, Math.min(820, Math.round(targetW * aspect)));
        const canvas = document.createElement('canvas');
        canvas.width = targetW;
        canvas.height = targetH;
        const ctx = canvas.getContext('2d');
        if (!ctx) {
          URL.revokeObjectURL(objectUrl);
          reject(new Error('Canvas wird nicht unterstützt.'));
          return;
        }
        ctx.drawImage(img, 0, 0, targetW, targetH);
        const dataUrl = canvas.toDataURL('image/jpeg', 0.88);
        URL.revokeObjectURL(objectUrl);
        resolve(dataUrl);
      } catch (err) {
        URL.revokeObjectURL(objectUrl);
        reject(err instanceof Error ? err : new Error('Bild konnte nicht verarbeitet werden.'));
      }
    };
    img.onerror = () => {
      URL.revokeObjectURL(objectUrl);
      reject(new Error('Bilddatei konnte nicht gelesen werden.'));
    };
    img.src = objectUrl;
  });
}

function hasPs4BlueHeader(img: HTMLImageElement): boolean {
  try {
    const sample = document.createElement('canvas');
    sample.width = 24;
    sample.height = 24;
    const sCtx = sample.getContext('2d');
    if (!sCtx) return false;
    sCtx.drawImage(img, 0, 0, 24, 24);
    const data = sCtx.getImageData(0, 0, 24, 3).data;
    let rSum = 0;
    let gSum = 0;
    let bSum = 0;
    const pixels = data.length / 4;
    for (let i = 0; i < data.length; i += 4) {
      rSum += data[i];
      gSum += data[i + 1];
      bSum += data[i + 2];
    }
    const rAvg = rSum / pixels;
    const gAvg = gSum / pixels;
    const bAvg = bSum / pixels;
    return bAvg > 105 && bAvg > rAvg + 42 && bAvg > gAvg + 15;
  } catch {
    return false;
  }
}

function wrapCanvasText(
  ctx: CanvasRenderingContext2D,
  text: string,
  x: number,
  y: number,
  maxWidth: number,
  lineHeight: number,
  maxLines: number
): number {
  const words = text.split(/\s+/).filter(Boolean);
  let line = '';
  let currentY = y;
  let lineCount = 0;

  for (let i = 0; i < words.length; i++) {
    const testLine = line ? `${line} ${words[i]}` : words[i];
    const metrics = ctx.measureText(testLine);
    if (metrics.width > maxWidth && line) {
      lineCount++;
      if (lineCount >= maxLines) {
        ctx.fillText(`${line.trim()}…`, x, currentY);
        return currentY + lineHeight;
      }
      ctx.fillText(line, x, currentY);
      line = words[i];
      currentY += lineHeight;
    } else {
      line = testLine;
    }
  }

  if (line) {
    ctx.fillText(line, x, currentY);
    currentY += lineHeight;
  }
  return currentY;
}

function drawPs4HeaderStrip(
  ctx: CanvasRenderingContext2D,
  width: number,
  headerHeight: number,
  badgeText?: string
) {
  const grad = ctx.createLinearGradient(0, 0, width, headerHeight);
  grad.addColorStop(0, '#003791');
  grad.addColorStop(0.6, '#0055C4');
  grad.addColorStop(1, '#0070D1');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, width, headerHeight);

  // Subtle white hairline under PS4 strip
  ctx.fillStyle = 'rgba(255, 255, 255, 0.28)';
  ctx.fillRect(0, headerHeight - 2, width, 2);

  // PlayStation-style geometric wordmark
  ctx.fillStyle = '#FFFFFF';
  ctx.font = '700 23px "Outfit", system-ui, sans-serif';
  ctx.textBaseline = 'middle';
  ctx.fillText('PS4', 22, headerHeight / 2);

  if (badgeText) {
    ctx.fillStyle = 'rgba(255, 255, 255, 0.85)';
    ctx.font = '500 12px "IBM Plex Mono", monospace';
    ctx.textAlign = 'right';
    ctx.fillText(badgeText, width - 20, headerHeight / 2);
    ctx.textAlign = 'left';
  }
}

function drawFallbackCoverArtwork(
  ctx: CanvasRenderingContext2D,
  width: number,
  height: number,
  headerHeight: number,
  game: Ps4Game
) {
  const accent = game.accentColor || '#0070D1';
  const bg = ctx.createLinearGradient(0, headerHeight, width, height);
  bg.addColorStop(0, '#12192b');
  bg.addColorStop(0.55, '#0b101b');
  bg.addColorStop(1, '#070a12');
  ctx.fillStyle = bg;
  ctx.fillRect(0, headerHeight, width, height - headerHeight);

  const radial = ctx.createRadialGradient(width * 0.5, height * 0.42, 20, width * 0.5, height * 0.42, 260);
  radial.addColorStop(0, `${accent}55`);
  radial.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = radial;
  ctx.fillRect(0, headerHeight, width, height - headerHeight);

  ctx.strokeStyle = 'rgba(255,255,255,0.08)';
  ctx.lineWidth = 2;
  ctx.strokeRect(26, headerHeight + 28, width - 52, height - headerHeight - 56);

  ctx.fillStyle = 'rgba(226, 232, 240, 0.72)';
  ctx.font = '500 15px "IBM Plex Mono", monospace';
  ctx.fillText((game.genre || game.contentType || 'PlayStation 4').toUpperCase(), 48, headerHeight + 92);

  ctx.fillStyle = '#FFFFFF';
  ctx.font = '700 40px "Outfit", system-ui, sans-serif';
  wrapCanvasText(ctx, game.title, 48, headerHeight + 150, width - 96, 48, 5);

  ctx.fillStyle = 'rgba(203, 213, 225, 0.75)';
  ctx.font = '500 16px "DM Sans", sans-serif';
  ctx.fillText(game.developer || game.publisher || 'PlayStation 4 Software', 48, height - 92);

  ctx.fillStyle = 'rgba(148, 163, 184, 0.85)';
  ctx.font = '500 15px "IBM Plex Mono", monospace';
  ctx.fillText(
    [game.cusaId, game.releaseYear, formatBytes(game.fileSizeBytes)].filter(Boolean).join(' · '),
    48,
    height - 62
  );
}

function drawUskCornerSticker(
  ctx: CanvasRenderingContext2D,
  height: number,
  uskRating: string
) {
  const uskNum = uskRating.replace(/[^0-9]/g, '');
  if (!uskNum) return;
  const uskColor =
    uskNum === '0'
      ? '#e2e8f0'
      : uskNum === '6'
        ? '#eab308'
        : uskNum === '12'
          ? '#22c55e'
          : uskNum === '16'
            ? '#0284c7'
            : '#dc2626';

  const bx = 20;
  const by = height - 62;
  ctx.fillStyle = uskColor;
  ctx.fillRect(bx, by, 42, 42);
  ctx.strokeStyle = 'rgba(255,255,255,0.9)';
  ctx.lineWidth = 2;
  ctx.strokeRect(bx, by, 42, 42);

  ctx.fillStyle = uskNum === '0' || uskNum === '6' ? '#0f172a' : '#FFFFFF';
  ctx.font = '700 8px "DM Sans", sans-serif';
  ctx.textAlign = 'center';
  ctx.fillText('USK', bx + 21, by + 13);
  ctx.font = '700 18px "Outfit", sans-serif';
  ctx.fillText(uskNum, bx + 21, by + 31);
  ctx.textAlign = 'left';
}

export function createFrontCoverTexture(
  game: Ps4Game,
  maxAnisotropy: number,
  onReady?: () => void
): THREE.CanvasTexture {
  const width = 512;
  const height = 682;
  const headerHeight = 52;

  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d')!;

  drawFallbackCoverArtwork(ctx, width, height, headerHeight, game);
  drawPs4HeaderStrip(ctx, width, headerHeight, game.region || 'EUR');

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = maxAnisotropy;

  const rawUrl = (game.coverUrl || '').trim();
  if (rawUrl) {
    const primaryUrl = resolveRenderableCoverUrl(rawUrl);
    let triedDirectFallback = false;

    const loadCoverImage = (src: string) => {
      const img = new Image();
      img.crossOrigin = 'anonymous';
      img.referrerPolicy = 'no-referrer';
      img.onload = () => {
        try {
          ctx.clearRect(0, 0, width, height);
          const alreadyHasHeader = hasPs4BlueHeader(img);
          const drawTopY = alreadyHasHeader ? 0 : headerHeight;
          const areaW = width;
          const areaH = height - drawTopY;

          const imgAspect = img.naturalWidth / Math.max(1, img.naturalHeight);
          const targetAspect = areaW / areaH;

          let sx = 0;
          let sy = 0;
          let sw = img.naturalWidth;
          let sh = img.naturalHeight;

          if (imgAspect > targetAspect) {
            sw = img.naturalHeight * targetAspect;
            sx = (img.naturalWidth - sw) / 2;
          } else {
            sh = img.naturalWidth / targetAspect;
            // Bias slightly toward top so key artwork and title logos remain centered
            sy = (img.naturalHeight - sh) * 0.25;
          }

          ctx.drawImage(img, sx, sy, sw, sh, 0, drawTopY, areaW, areaH);

          if (!alreadyHasHeader) {
            drawPs4HeaderStrip(ctx, width, headerHeight, game.region || 'EUR');
            if (game.uskRating) {
              drawUskCornerSticker(ctx, height, game.uskRating);
            }
          }

          texture.needsUpdate = true;
          onReady?.();
        } catch {
          // Keep fallback cover if canvas draw fails
        }
      };
      img.onerror = () => {
        if (!triedDirectFallback && src !== rawUrl && /^https:\/\//i.test(rawUrl)) {
          triedDirectFallback = true;
          loadCoverImage(rawUrl);
        }
      };
      img.src = src;
    };

    loadCoverImage(primaryUrl);
  }

  return texture;
}

export function createSpineTexture(game: Ps4Game, maxAnisotropy: number): THREE.CanvasTexture {
  const width = 96;
  const height = 682;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d')!;

  ctx.fillStyle = '#0c1322';
  ctx.fillRect(0, 0, width, height);

  ctx.fillStyle = '#0055C4';
  ctx.fillRect(0, 0, width, 54);
  ctx.fillStyle = '#FFFFFF';
  ctx.font = '700 20px "Outfit", sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('PS4', width / 2, 27);

  ctx.fillStyle = game.accentColor || '#0070D1';
  ctx.fillRect(0, 54, width, 4);

  ctx.save();
  ctx.translate(width / 2, height / 2 + 10);
  ctx.rotate(Math.PI / 2);
  ctx.fillStyle = '#F8FAFC';
  ctx.font = '600 22px "Outfit", sans-serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  const shortTitle = game.title.length > 28 ? `${game.title.slice(0, 26)}…` : game.title;
  ctx.fillText(shortTitle, 0, 0);
  ctx.restore();

  ctx.fillStyle = '#94A3B8';
  ctx.font = '500 11px "IBM Plex Mono", monospace';
  ctx.textAlign = 'center';
  ctx.fillText(game.cusaId || 'PS4', width / 2, height - 24);

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = maxAnisotropy;
  return texture;
}

export function createBackCoverTexture(
  game: Ps4Game,
  maxAnisotropy: number,
  onReady?: () => void
): THREE.CanvasTexture {
  const width = 512;
  const height = 682;
  const headerHeight = 52;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d')!;

  ctx.fillStyle = '#0e1525';
  ctx.fillRect(0, 0, width, height);

  drawPs4HeaderStrip(ctx, width, headerHeight, game.cusaId || 'BLU-RAY DISC');

  ctx.fillStyle = '#60A5FA';
  ctx.font = '600 18px "Outfit", sans-serif';
  let nextY = wrapCanvasText(
    ctx,
    game.backCoverNote || game.genre || 'PlayStation 4 Edition',
    32,
    headerHeight + 52,
    width - 64,
    24,
    3
  );

  ctx.fillStyle = 'rgba(255,255,255,0.1)';
  ctx.fillRect(32, nextY + 10, width - 64, 1);

  ctx.fillStyle = '#E2E8F0';
  ctx.font = '400 17px "DM Sans", sans-serif';
  nextY = wrapCanvasText(
    ctx,
    game.description || 'Keine Spielbeschreibung hinterlegt. Lade die Spieldaten automatisch nach, um Cover und Text abzurufen.',
    32,
    nextY + 42,
    width - 64,
    26,
    9
  );

  const boxY = height - 210;
  ctx.fillStyle = 'rgba(255,255,255,0.04)';
  ctx.fillRect(32, boxY, width - 64, 112);
  ctx.strokeStyle = 'rgba(255,255,255,0.1)';
  ctx.lineWidth = 1;
  ctx.strokeRect(32, boxY, width - 64, 112);

  ctx.fillStyle = '#94A3B8';
  ctx.font = '500 13px "IBM Plex Mono", monospace';
  ctx.fillText(`ENTWICKLER : ${game.developer || '—'}`, 48, boxY + 26);
  ctx.fillText(`PUBLISHER  : ${game.publisher || '—'}`, 48, boxY + 50);
  ctx.fillText(`GRÖSSE     : ${formatBytes(game.fileSizeBytes)} (${game.version || 'v01.00'})`, 48, boxY + 74);
  ctx.fillText(`LAUFWERK   : ${game.driveLabel || 'Lokal'}`, 48, boxY + 98);

  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(width - 172, height - 74, 140, 46);
  ctx.fillStyle = '#0F172A';
  for (let i = 0; i < 28; i++) {
    const bw = i % 3 === 0 ? 3 : 1.5;
    ctx.fillRect(width - 164 + i * 4.5, height - 68, bw, 34);
  }

  ctx.fillStyle = '#94A3B8';
  ctx.font = '500 13px "IBM Plex Mono", monospace';
  ctx.fillText(`${game.uskRating || 'USK'} · ${game.releaseYear || 'PS4'}`, 32, height - 46);

  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.anisotropy = maxAnisotropy;

  const rawBackUrl = (game.backCoverUrl || '').trim();
  if (rawBackUrl) {
    const primaryUrl = resolveRenderableCoverUrl(rawBackUrl);
    let triedDirect = false;

    const loadBackImage = (src: string) => {
      const img = new Image();
      img.crossOrigin = 'anonymous';
      img.referrerPolicy = 'no-referrer';
      img.onload = () => {
        try {
          ctx.clearRect(0, 0, width, height);
          const imgAspect = img.naturalWidth / Math.max(1, img.naturalHeight);
          const targetAspect = width / height;

          let sx = 0;
          let sy = 0;
          let sw = img.naturalWidth;
          let sh = img.naturalHeight;

          if (imgAspect > targetAspect) {
            sw = img.naturalHeight * targetAspect;
            sx = (img.naturalWidth - sw) / 2;
          } else {
            sh = img.naturalWidth / targetAspect;
            sy = (img.naturalHeight - sh) / 2;
          }

          ctx.drawImage(img, sx, sy, sw, sh, 0, 0, width, height);
          texture.needsUpdate = true;
          onReady?.();
        } catch {
          // Keep generated back cover if drawing fails
        }
      };
      img.onerror = () => {
        if (!triedDirect && src !== rawBackUrl && /^https:\/\//i.test(rawBackUrl)) {
          triedDirect = true;
          loadBackImage(rawBackUrl);
        }
      };
      img.src = src;
    };

    loadBackImage(primaryUrl);
  }

  return texture;
}

export function createWalnutWoodTexture(maxAnisotropy: number): THREE.CanvasTexture {
  const width = 512;
  const height = 512;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d')!;

  // Warm matte European/American walnut base
  const baseGrad = ctx.createLinearGradient(0, 0, width, height);
  baseGrad.addColorStop(0, '#5a3d2b');
  baseGrad.addColorStop(0.5, '#4c3222');
  baseGrad.addColorStop(1, '#5d402d');
  ctx.fillStyle = baseGrad;
  ctx.fillRect(0, 0, width, height);

  // Broad subtle plank tone shifts
  for (let i = 0; i < 42; i++) {
    const y = (i / 42) * height;
    const h = 4 + (i % 7) * 2;
    ctx.fillStyle =
      i % 2 === 0 ? 'rgba(30, 17, 10, 0.16)' : 'rgba(130, 92, 65, 0.12)';
    ctx.fillRect(0, y, width, h);
  }

  // Flowing organic grain fibers
  for (let i = 0; i < 240; i++) {
    const y = (i / 240) * height;
    const h = 0.8 + (i % 3) * 0.7;
    ctx.fillStyle =
      i % 4 === 0
        ? 'rgba(20, 11, 6, 0.36)'
        : i % 4 === 1
          ? 'rgba(122, 84, 58, 0.22)'
          : i % 4 === 2
            ? 'rgba(42, 25, 16, 0.26)'
            : 'rgba(84, 55, 37, 0.20)';
    ctx.beginPath();
    ctx.moveTo(0, y);
    const freq = 1 + (i % 2);
    const amp = 1.6 + (i % 5) * 0.75;
    for (let x = 0; x <= width; x += 24) {
      const wave =
        Math.sin((x / width) * Math.PI * 2 * freq + i * 0.28) * amp +
        Math.cos((x / width) * Math.PI * 4 - i * 0.14) * 0.8;
      ctx.lineTo(x, y + wave);
    }
    ctx.lineTo(width, y + h);
    ctx.lineTo(0, y + h);
    ctx.closePath();
    ctx.fill();
  }

  // Fine matte wood pores
  for (let p = 0; p < 550; p++) {
    const px = (p * 97) % width;
    const py = (p * 193) % height;
    ctx.fillStyle = 'rgba(18, 10, 5, 0.24)';
    ctx.fillRect(px, py, 6 + (p % 18), 0.9);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.anisotropy = maxAnisotropy;
  return tex;
}

export function createTravertineTexture(maxAnisotropy: number): THREE.CanvasTexture {
  const width = 512;
  const height = 512;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d')!;

  const grad = ctx.createLinearGradient(0, 0, width, height);
  grad.addColorStop(0, '#cfc3b2');
  grad.addColorStop(0.5, '#d8cdbc');
  grad.addColorStop(1, '#c4b6a3');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, width, height);

  // Subtle horizontal limestone/travertine veins
  for (let i = 0; i < 160; i++) {
    const y = (i / 160) * height;
    const h = 1.5 + (i % 6);
    ctx.fillStyle =
      i % 3 === 0
        ? 'rgba(148, 132, 112, 0.20)'
        : i % 3 === 1
          ? 'rgba(235, 226, 212, 0.24)'
          : 'rgba(176, 160, 140, 0.14)';
    ctx.fillRect(0, y, width, h);
  }

  // Soft cloudy plaster patina
  for (let k = 0; k < 28; k++) {
    const cx = (k * 131) % width;
    const cy = (k * 89) % height;
    const rad = 45 + (k % 5) * 18;
    const rg = ctx.createRadialGradient(cx, cy, 4, cx, cy, rad);
    rg.addColorStop(0, k % 2 === 0 ? 'rgba(240, 232, 220, 0.16)' : 'rgba(140, 124, 106, 0.12)');
    rg.addColorStop(1, 'rgba(200, 188, 170, 0)');
    ctx.fillStyle = rg;
    ctx.fillRect(cx - rad, cy - rad, rad * 2, rad * 2);
  }

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.wrapS = THREE.RepeatWrapping;
  tex.wrapT = THREE.RepeatWrapping;
  tex.anisotropy = maxAnisotropy;
  return tex;
}
