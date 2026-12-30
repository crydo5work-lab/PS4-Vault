import { useEffect, useMemo, useRef, useState } from 'react';
import * as THREE from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';
import { RoomEnvironment } from 'three/addons/environments/RoomEnvironment.js';
import {
  Check,
  CheckSquare,
  ChevronDown,
  ChevronLeft,
  ChevronRight,
  ChevronUp,
  Disc,
  Download,
  Heart,
  RotateCw,
  Search,
  Sparkles,
  Trash2,
  X,
} from 'lucide-react';
import { GalleryLayout, GalleryTheme, PlayStatus, Ps4Game, SortKey } from '../types/ps4';
import { SORT_OPTIONS } from '../utils/gameSort';
import {
  createBackCoverTexture,
  createFrontCoverTexture,
  createSpineTexture,
  createTravertineTexture,
  createWalnutWoodTexture,
  resolveRenderableCoverUrl,
} from '../utils/coverTexture';
import { getGalleryGridColumns } from '../utils/galleryGrid';
import { formatBytes } from '../utils/ps4Parser';

const PLAY_STATUSES: PlayStatus[] = ['Offen', 'Spiele ich', 'Durchgespielt', 'Archiviert'];

interface Ps4Gallery3DProps {
  games: Ps4Game[];
  allDrives: string[];
  focusedGameId: string | null;
  detailOpen: boolean;
  onFocusGame: (gameId: string | null) => void;
  onOpenGameDetail: (gameId: string) => void;
  onCloseDetail: () => void;
  layout: GalleryLayout;
  onChangeLayout: (layout: GalleryLayout) => void;
  theme: GalleryTheme;
  onChangeTheme: (theme: GalleryTheme) => void;
  inspectBack: boolean;
  onToggleInspectBack: () => void;
  searchQuery: string;
  onSearchChange: (value: string) => void;
  driveFilter: string;
  onDriveFilterChange: (drive: string) => void;
  sortBy: SortKey;
  onSortChange: (sort: SortKey) => void;
  missingMetadataCount: number;
  isEnrichingBatch: boolean;
  enrichProgress: { done: number; total: number } | null;
  onEnrichAllMissing: () => void;
  onOpenScanModal: () => void;
  selectedGameIds: string[];
  multiSelectMode: boolean;
  onToggleMultiSelectMode: () => void;
  onToggleSelectGame: (gameId: string) => void;
  onSetSelectedGames: (ids: string[]) => void;
  onClearSelection: () => void;
  onBulkDeleteGames: (ids: string[]) => Promise<void>;
  onBulkUpdateStatus: (ids: string[], status: PlayStatus) => Promise<void>;
  onBulkSetFavorite: (ids: string[], favorite: boolean) => Promise<void>;
  onBulkEnrichGames: (ids: string[]) => void;
}

interface CaseRig {
  gameId: string;
  renderKey: string;
  root: THREE.Group;
  hitMesh: THREE.Mesh;
  haloMesh: THREE.Mesh;
  selectFrame: THREE.LineSegments;
  selectBadge: THREE.Mesh;
  targetPos: THREE.Vector3;
  targetRotX: number;
  targetRotY: number;
  targetScale: number;
  disposables: {
    textures: THREE.Texture[];
    materials: THREE.Material[];
    geometries: THREE.BufferGeometry[];
  };
}

const _vec3A = new THREE.Vector3();

function shortestAngleDiff(current: number, target: number): number {
  let diff = (target - current) % (Math.PI * 2);
  if (diff > Math.PI) diff -= Math.PI * 2;
  if (diff < -Math.PI) diff += Math.PI * 2;
  return diff;
}

function detectSoftwareWebGL(): boolean {
  try {
    const canvas = document.createElement('canvas');
    const gl = canvas.getContext('webgl2');
    if (!gl) return true;
    const ext = gl.getExtension('WEBGL_debug_renderer_info');
    const param = ext ? ext.UNMASKED_RENDERER_WEBGL : gl.RENDERER;
    const gpu = String(gl.getParameter(param) || '');
    gl.getExtension('WEBGL_lose_context')?.loseContext();
    return /SwiftShader|llvmpipe|softpipe|Software|Basic Render/i.test(gpu);
  } catch {
    return true;
  }
}

function createSoftShadowTexture(): THREE.CanvasTexture {
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;
  const grad = ctx.createRadialGradient(size / 2, size / 2, 4, size / 2, size / 2, size / 2);
  grad.addColorStop(0, 'rgba(0, 0, 0, 0.72)');
  grad.addColorStop(0.55, 'rgba(0, 0, 0, 0.28)');
  grad.addColorStop(1, 'rgba(0, 0, 0, 0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, size, size);
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createSelectionBadgeTexture(): THREE.CanvasTexture {
  const size = 128;
  const canvas = document.createElement('canvas');
  canvas.width = size;
  canvas.height = size;
  const ctx = canvas.getContext('2d')!;

  ctx.clearRect(0, 0, size, size);
  ctx.beginPath();
  ctx.arc(size / 2, size / 2, 54, 0, Math.PI * 2);
  ctx.fillStyle = '#0070D1';
  ctx.fill();
  ctx.lineWidth = 8;
  ctx.strokeStyle = '#FFFFFF';
  ctx.stroke();

  ctx.beginPath();
  ctx.moveTo(38, 66);
  ctx.lineTo(56, 84);
  ctx.lineTo(92, 46);
  ctx.lineWidth = 11;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  ctx.strokeStyle = '#FFFFFF';
  ctx.stroke();

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

function createShelfSpotlightGlowTexture(): THREE.CanvasTexture {
  const width = 256;
  const height = 256;
  const canvas = document.createElement('canvas');
  canvas.width = width;
  canvas.height = height;
  const ctx = canvas.getContext('2d')!;

  ctx.clearRect(0, 0, width, height);
  const grad = ctx.createRadialGradient(width / 2, 16, 4, width / 2, 68, 175);
  grad.addColorStop(0, 'rgba(255, 240, 200, 0.92)');
  grad.addColorStop(0.28, 'rgba(255, 214, 150, 0.45)');
  grad.addColorStop(0.62, 'rgba(235, 178, 108, 0.14)');
  grad.addColorStop(1, 'rgba(200, 140, 75, 0)');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, width, height);

  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  return tex;
}

export default function Ps4Gallery3D({
  games,
  allDrives,
  focusedGameId,
  detailOpen,
  onFocusGame,
  onOpenGameDetail,
  onCloseDetail,
  layout,
  onChangeLayout,
  theme,
  onChangeTheme,
  inspectBack,
  onToggleInspectBack,
  searchQuery,
  onSearchChange,
  driveFilter,
  onDriveFilterChange,
  sortBy,
  onSortChange,
  missingMetadataCount,
  isEnrichingBatch,
  enrichProgress,
  onEnrichAllMissing,
  onOpenScanModal,
  selectedGameIds,
  multiSelectMode,
  onToggleMultiSelectMode,
  onToggleSelectGame,
  onSetSelectedGames,
  onClearSelection,
  onBulkDeleteGames,
  onBulkUpdateStatus,
  onBulkSetFavorite,
  onBulkEnrichGames,
}: Ps4Gallery3DProps) {
  const mountRef = useRef<HTMLDivElement | null>(null);
  const [dockCollapsed, setDockCollapsed] = useState(false);
  const [hoveredGame, setHoveredGame] = useState<Ps4Game | null>(null);
  const [webglUnavailable, setWebglUnavailable] = useState(false);
  const [confirmBulkDelete, setConfirmBulkDelete] = useState(false);

  const gamesRef = useRef(games);
  gamesRef.current = games;
  const focusedIdRef = useRef(focusedGameId);
  focusedIdRef.current = focusedGameId;
  const detailOpenRef = useRef(detailOpen);
  detailOpenRef.current = detailOpen;
  const layoutRef = useRef(layout);
  layoutRef.current = layout;
  const themeRef = useRef(theme);
  themeRef.current = theme;
  const inspectBackRef = useRef(inspectBack);
  inspectBackRef.current = inspectBack;
  const selectedIdsRef = useRef<Set<string>>(new Set(selectedGameIds));
  selectedIdsRef.current = new Set(selectedGameIds);
  const multiSelectModeRef = useRef(multiSelectMode);
  multiSelectModeRef.current = multiSelectMode;
  const onFocusRef = useRef(onFocusGame);
  onFocusRef.current = onFocusGame;
  const onOpenDetailRef = useRef(onOpenGameDetail);
  onOpenDetailRef.current = onOpenGameDetail;
  const onToggleSelectRef = useRef(onToggleSelectGame);
  onToggleSelectRef.current = onToggleSelectGame;

  const sceneApiRef = useRef<{
    rebuildCases: () => void;
    updateTargets: (focusCamera?: boolean) => void;
    syncSelectionVisuals: () => void;
    applyTheme: () => void;
    spinArcBySteps: (deltaSteps: number) => void;
    syncArcToFocused: () => void;
    requestRender: () => void;
  } | null>(null);

  const gamesSignature = useMemo(
    () =>
      games
        .map((g) => {
          const front = g.coverUrl
            ? `${g.coverUrl.length}:${g.coverUrl.slice(0, 32)}:${g.coverUrl.slice(-20)}`
            : '';
          const back = g.backCoverUrl
            ? `${g.backCoverUrl.length}:${g.backCoverUrl.slice(0, 32)}:${g.backCoverUrl.slice(-20)}`
            : '';
          return `${g.id}:${g.title}:${front}:${back}:${g.cusaId}:${g.description.slice(0, 20)}:${g.accentColor}:${g.uskRating}`;
        })
        .join('|'),
    [games]
  );

  const focusedGame = useMemo(
    () => games.find((g) => g.id === focusedGameId) ?? null,
    [games, focusedGameId]
  );

  const focusedIndex = useMemo(
    () => games.findIndex((g) => g.id === focusedGameId),
    [games, focusedGameId]
  );

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === 'INPUT' || target.tagName === 'TEXTAREA' || target.tagName === 'SELECT')
      ) {
        return;
      }
      if (e.key.toLowerCase() === 'h') {
        setDockCollapsed((prev) => !prev);
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, []);

  useEffect(() => {
    const container = mountRef.current;
    if (!container) return;

    let renderer: THREE.WebGLRenderer;
    const isSoftwareGl = detectSoftwareWebGL();

    try {
      renderer = new THREE.WebGLRenderer({
        antialias: !isSoftwareGl,
        powerPreference: 'high-performance',
      });
    } catch {
      setWebglUnavailable(true);
      return;
    }

    renderer.outputColorSpace = THREE.SRGBColorSpace;
    renderer.toneMapping = THREE.ACESFilmicToneMapping;
    renderer.toneMappingExposure = 1.12;
    renderer.setPixelRatio(isSoftwareGl ? 1 : Math.min(window.devicePixelRatio, 2));
    renderer.shadowMap.enabled = !isSoftwareGl;
    renderer.shadowMap.type = THREE.PCFSoftShadowMap;
    renderer.setSize(container.clientWidth || 1200, container.clientHeight || 720);

    container.innerHTML = '';
    container.appendChild(renderer.domElement);

    const handleContextLost = (e: Event) => {
      e.preventDefault();
      setWebglUnavailable(true);
    };
    const handleContextRestored = () => {
      setWebglUnavailable(false);
    };
    renderer.domElement.addEventListener('webglcontextlost', handleContextLost);
    renderer.domElement.addEventListener('webglcontextrestored', handleContextRestored);

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(0x090d15);
    scene.fog = new THREE.FogExp2(0x090d15, 0.025);

    const pmremGenerator = new THREE.PMREMGenerator(renderer);
    const envTex = pmremGenerator.fromScene(new RoomEnvironment(), 0.04).texture;
    scene.environment = envTex;
    pmremGenerator.dispose();

    const camera = new THREE.PerspectiveCamera(
      42,
      (container.clientWidth || 1200) / Math.max(1, container.clientHeight || 720),
      0.1,
      140
    );
    camera.position.set(0, 2.25, 6.2);

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = !isSoftwareGl;
    controls.dampingFactor = 0.065;
    controls.minDistance = 2.2;
    controls.maxDistance = 24;
    controls.maxPolarAngle = Math.PI * 0.495;
    controls.minPolarAngle = 0.22;
    controls.target.set(0, 0.95, 0);

    // 3-Point Studio Lighting Rig
    const hemiLight = new THREE.HemisphereLight(0x88b4ff, 0x0b101b, 0.78);
    scene.add(hemiLight);

    const keyLight = new THREE.DirectionalLight(0xfff1de, 2.1);
    keyLight.position.set(6.5, 10, 8.5);
    keyLight.castShadow = !isSoftwareGl;
    keyLight.shadow.mapSize.set(1024, 1024);
    keyLight.shadow.camera.near = 1;
    keyLight.shadow.camera.far = 40;
    keyLight.shadow.camera.left = -14;
    keyLight.shadow.camera.right = 14;
    keyLight.shadow.camera.top = 12;
    keyLight.shadow.camera.bottom = -12;
    keyLight.shadow.bias = -0.0005;
    keyLight.shadow.normalBias = 0.02;
    scene.add(keyLight);

    const rimLight = new THREE.DirectionalLight(0x3b82f6, 1.35);
    rimLight.position.set(-7, 5, -7);
    scene.add(rimLight);

    const maxAniso = renderer.capabilities.getMaxAnisotropy();
    const walnutTexture = createWalnutWoodTexture(maxAniso);
    walnutTexture.repeat.set(3, 3);

    const travertineTexture = createTravertineTexture(maxAniso);
    travertineTexture.repeat.set(4, 3);

    const floorGeo = new THREE.PlaneGeometry(70, 70);
    const floorMat = new THREE.MeshStandardMaterial({
      color: 0x0c121e,
      roughness: 0.28,
      metalness: 0.35,
    });
    const floorMesh = new THREE.Mesh(floorGeo, floorMat);
    floorMesh.rotation.x = -Math.PI / 2;
    floorMesh.position.y = 0;
    floorMesh.receiveShadow = true;
    scene.add(floorMesh);

    // Architectural Sunlit Travertine Room (Visible in 02 Walnuss)
    const walnutRoomGroup = new THREE.Group();
    const wallMat = new THREE.MeshStandardMaterial({
      map: travertineTexture,
      color: 0xd6cab7,
      roughness: 0.84,
      metalness: 0.02,
    });
    const ceilingMat = new THREE.MeshStandardMaterial({
      color: 0xe3dacb,
      roughness: 0.88,
      metalness: 0.0,
    });

    const backWall = new THREE.Mesh(new THREE.PlaneGeometry(60, 24), wallMat);
    backWall.position.set(0, 11, -6.5);
    backWall.receiveShadow = true;
    walnutRoomGroup.add(backWall);

    const leftWall = new THREE.Mesh(new THREE.PlaneGeometry(36, 24), wallMat);
    leftWall.rotation.y = Math.PI / 2;
    leftWall.position.set(-14.2, 11, 4);
    leftWall.receiveShadow = true;
    walnutRoomGroup.add(leftWall);

    // Sunlit right architectural travertine column/wall framing the right edge of the screenshot
    const rightSunlitWallMat = new THREE.MeshStandardMaterial({
      map: travertineTexture,
      color: 0xe6dac7,
      roughness: 0.72,
      metalness: 0.02,
      emissive: new THREE.Color(0x3a2e1f),
      emissiveIntensity: 0.25,
    });
    const rightWall = new THREE.Mesh(new THREE.PlaneGeometry(32, 24), rightSunlitWallMat);
    rightWall.rotation.y = -Math.PI / 2;
    rightWall.position.set(10.8, 11, 3);
    rightWall.receiveShadow = true;
    walnutRoomGroup.add(rightWall);

    const ceiling = new THREE.Mesh(new THREE.PlaneGeometry(60, 38), ceilingMat);
    ceiling.rotation.x = Math.PI / 2;
    ceiling.position.set(0, 10.6, 3);
    walnutRoomGroup.add(ceiling);

    // Subtle warm low wood bench peeking near sunlit far-right hallway
    const benchMat = new THREE.MeshStandardMaterial({
      map: walnutTexture,
      color: 0x7b5b43,
      roughness: 0.55,
      metalness: 0.04,
    });
    const sideBench = new THREE.Mesh(new THREE.BoxGeometry(2.8, 0.14, 1.3), benchMat);
    sideBench.position.set(9.4, 1.05, -2.5);
    walnutRoomGroup.add(sideBench);

    const walnutCabinetMat = new THREE.MeshStandardMaterial({
      map: walnutTexture,
      color: 0x76543d,
      roughness: 0.42,
      metalness: 0.05,
    });
    const walnutSideSlabMat = new THREE.MeshStandardMaterial({
      map: walnutTexture,
      color: 0x62422d,
      roughness: 0.46,
      metalness: 0.04,
    });
    const walnutInnerBackMat = new THREE.MeshStandardMaterial({
      map: walnutTexture,
      color: 0x3b2619,
      roughness: 0.58,
      metalness: 0.03,
    });
    const brassBezelMat = new THREE.MeshStandardMaterial({
      color: 0xc9a864,
      roughness: 0.24,
      metalness: 0.88,
    });
    const puckGlowMat = new THREE.MeshBasicMaterial({
      color: 0xfff6dc,
    });
    const spotlightGlowTex = createShelfSpotlightGlowTexture();
    const spotlightConeMat = new THREE.MeshBasicMaterial({
      map: spotlightGlowTex,
      transparent: true,
      opacity: 0.34,
      depthWrite: false,
      blending: THREE.AdditiveBlending,
    });
    const spotlightConeGeo = new THREE.PlaneGeometry(2.25, 1.65);

    const spineFillerCaseMat = new THREE.MeshPhysicalMaterial({
      color: 0x004ec4,
      roughness: 0.2,
      metalness: 0.05,
      clearcoat: 0.88,
    });
    const spineFillerHeaderMat = new THREE.MeshStandardMaterial({
      color: 0x005ee0,
      roughness: 0.22,
    });
    const spinePaletteColors = [0x1b1f27, 0xd9d4ca, 0x262d3a, 0x8b2c25, 0x2c4257, 0xb8a37e, 0x16181d, 0xc7ccd4];
    const spineLabelMats = spinePaletteColors.map(
      (hex) =>
        new THREE.MeshStandardMaterial({
          color: hex,
          roughness: 0.38,
        })
    );
    const spineTextStripLightMat = new THREE.MeshBasicMaterial({ color: 0xe8e4dc, transparent: true, opacity: 0.72 });
    const spineTextStripDarkMat = new THREE.MeshBasicMaterial({ color: 0x1c1e24, transparent: true, opacity: 0.65 });

    const fillerBodyGeo = new THREE.BoxGeometry(0.118, 1.56, 0.98);
    const fillerLabelGeo = new THREE.BoxGeometry(0.098, 1.18, 0.016);
    const fillerHeadGeo = new THREE.BoxGeometry(0.102, 0.22, 0.018);
    const fillerLogoGeo = new THREE.BoxGeometry(0.036, 0.56, 0.02);

    function createFillerSpineRow(
      count: number,
      startX: number,
      y: number,
      z: number,
      seedOffset = 0
    ): THREE.Group {
      const row = new THREE.Group();
      const fw = 0.118;
      const fh = 1.56;
      const fd = 0.98;

      for (let i = 0; i < count; i++) {
        const x = startX + i * (fw + 0.012);
        const palIdx = (i * 5 + seedOffset * 3) % spineLabelMats.length;
        const isLightSpine = palIdx === 1 || palIdx === 5 || palIdx === 7;

        const c = new THREE.Mesh(fillerBodyGeo, spineFillerCaseMat);
        c.position.set(x, y + fh / 2, z);
        c.castShadow = true;
        c.receiveShadow = true;
        row.add(c);

        const lbl = new THREE.Mesh(fillerLabelGeo, spineLabelMats[palIdx]);
        lbl.position.set(x, y + fh * 0.41, z + fd / 2 + 0.005);
        row.add(lbl);

        const hd = new THREE.Mesh(fillerHeadGeo, spineFillerHeaderMat);
        hd.position.set(x, y + fh - 0.13, z + fd / 2 + 0.006);
        row.add(hd);

        const strip = new THREE.Mesh(
          fillerLogoGeo,
          isLightSpine ? spineTextStripDarkMat : spineTextStripLightMat
        );
        strip.position.set(x, y + fh * 0.45 + ((i % 3) - 1) * 0.08, z + fd / 2 + 0.012);
        row.add(strip);
      }
      return row;
    }

    function addWingSpotlight(parent: THREE.Group, x: number, yUnderside: number, z: number, backZ: number) {
      const bezel = new THREE.Mesh(new THREE.CylinderGeometry(0.1, 0.1, 0.022, 16), brassBezelMat);
      bezel.position.set(x, yUnderside - 0.006, z);
      parent.add(bezel);
      const lens = new THREE.Mesh(new THREE.CylinderGeometry(0.075, 0.075, 0.025, 16), puckGlowMat);
      lens.position.set(x, yUnderside - 0.008, z);
      parent.add(lens);
      const glow = new THREE.Mesh(spotlightConeGeo, spotlightConeMat);
      glow.position.set(x, yUnderside - 0.78, backZ + 0.02);
      parent.add(glow);
    }

    // Recessed left-side walnut bookcase wing (visible on the far left ~22% in the screenshot)
    const leftWingCabinet = new THREE.Group();
    const lwW = 5.4;
    const lwBaseH = 0.88;
    const lwTierH = 1.98;
    const lwTiers = 4;
    const lwH = lwBaseH + lwTiers * lwTierH + 0.55;
    const lwD = 1.18;
    const lwBackZ = -lwD / 2 + 0.06;

    const lwBack = new THREE.Mesh(new THREE.BoxGeometry(lwW, lwH, 0.08), walnutInnerBackMat);
    lwBack.position.set(0, lwH / 2, -lwD / 2);
    lwBack.receiveShadow = true;
    leftWingCabinet.add(lwBack);

    [-lwW / 2, lwW / 2].forEach((sx) => {
      const side = new THREE.Mesh(new THREE.BoxGeometry(0.18, lwH, lwD + 0.08), walnutSideSlabMat);
      side.position.set(sx, lwH / 2, 0.02);
      side.castShadow = true;
      side.receiveShadow = true;
      leftWingCabinet.add(side);
    });

    const lwBase = new THREE.Mesh(new THREE.BoxGeometry(lwW + 0.18, lwBaseH, lwD + 0.04), walnutCabinetMat);
    lwBase.position.set(0, lwBaseH / 2, 0.01);
    leftWingCabinet.add(lwBase);

    const lwCrown = new THREE.Mesh(new THREE.BoxGeometry(lwW + 0.24, 0.56, lwD + 0.1), walnutCabinetMat);
    lwCrown.position.set(0, lwH - 0.28, 0.04);
    leftWingCabinet.add(lwCrown);

    for (let t = 0; t <= lwTiers; t++) {
      const ty = lwBaseH + t * lwTierH;
      const plank = new THREE.Mesh(new THREE.BoxGeometry(lwW, 0.13, lwD), walnutCabinetMat);
      plank.position.set(0, ty - 0.065, 0);
      plank.receiveShadow = true;
      plank.castShadow = true;
      leftWingCabinet.add(plank);

      if (t > 0) {
        addWingSpotlight(leftWingCabinet, -1.25, ty - 0.13, 0.15, lwBackZ);
        addWingSpotlight(leftWingCabinet, 1.25, ty - 0.13, 0.15, lwBackZ);
      }

      if (t < lwTiers) {
        leftWingCabinet.add(createFillerSpineRow(28, -2.42, ty, -0.02, t * 7 + 1));
      }
    }

    // Store wing display cover anchor slots so we can dress them with subtle real cover cards if available
    const wingCoverMatList: THREE.MeshStandardMaterial[] = [];
    const wingDisplayGroup = new THREE.Group();
    leftWingCabinet.add(wingDisplayGroup);
    const wingCaseColors = [0x2a3b4f, 0x7c2d23, 0x5c4f3a, 0x203242];
    for (let t = 0; t < lwTiers; t++) {
      const ty = lwBaseH + t * lwTierH;
      const disp = new THREE.Group();
      const box = new THREE.Mesh(new THREE.BoxGeometry(1.18, 1.54, 0.12), spineFillerCaseMat);
      disp.add(box);
      const artMat = new THREE.MeshStandardMaterial({
        color: wingCaseColors[t % wingCaseColors.length],
        roughness: 0.35,
      });
      wingCoverMatList.push(artMat);
      const art = new THREE.Mesh(new THREE.PlaneGeometry(1.12, 1.48), artMat);
      art.position.z = 0.064;
      disp.add(art);
      disp.position.set(1.52, ty + 0.77, 0.14);
      disp.rotation.y = -0.22;
      disp.rotation.x = -0.06;
      wingDisplayGroup.add(disp);
    }

    leftWingCabinet.position.set(-10.65, 0, -2.95);
    leftWingCabinet.rotation.y = 0.06;
    walnutRoomGroup.add(leftWingCabinet);

    walnutRoomGroup.visible = false;
    scene.add(walnutRoomGroup);

    // Obsidian studio concentric ring accents (centered around the 360° carousel)
    const obsidianRingsGroup = new THREE.Group();
    const ringMat = new THREE.MeshBasicMaterial({
      color: 0x1d4ed8,
      transparent: true,
      opacity: 0.26,
      side: THREE.DoubleSide,
    });
    [3.8, 6.2, 8.8].forEach((radius) => {
      const rGeo = new THREE.RingGeometry(radius - 0.015, radius + 0.015, 96);
      const rMesh = new THREE.Mesh(rGeo, ringMat);
      rMesh.rotation.x = -Math.PI / 2;
      rMesh.position.y = 0.004;
      obsidianRingsGroup.add(rMesh);
    });
    scene.add(obsidianRingsGroup);

    const shelfGroup = new THREE.Group();
    scene.add(shelfGroup);

    const casesGroup = new THREE.Group();
    scene.add(casesGroup);

    const softShadowTex = createSoftShadowTexture();

    const caseW = 1.35;
    const caseH = 1.72;
    const caseD = 0.14;
    const shellGeo = new THREE.BoxGeometry(caseW, caseH, caseD);
    const frontGeo = new THREE.PlaneGeometry(caseW - 0.04, caseH - 0.04);
    const spineGeo = new THREE.PlaneGeometry(caseD - 0.02, caseH - 0.04);
    const topLipGeo = new THREE.BoxGeometry(caseW + 0.008, 0.024, caseD + 0.008);
    const claspGeo = new THREE.BoxGeometry(0.028, 0.42, caseD * 0.65);
    const hitGeo = new THREE.BoxGeometry(caseW + 0.08, caseH + 0.08, caseD + 0.14);
    const shadowGeo = new THREE.PlaneGeometry(1.75, 1.05);
    const haloGeo = new THREE.RingGeometry(0.68, 0.74, 40);
    const selectOutlineBoxGeo = new THREE.BoxGeometry(caseW + 0.09, caseH + 0.09, caseD + 0.09);
    const selectOutlineEdgesGeo = new THREE.EdgesGeometry(selectOutlineBoxGeo);
    selectOutlineBoxGeo.dispose();
    const selectBadgeGeo = new THREE.PlaneGeometry(0.36, 0.36);
    const selectBadgeTex = createSelectionBadgeTexture();
    const selectBadgeMat = new THREE.MeshBasicMaterial({
      map: selectBadgeTex,
      transparent: true,
      depthTest: false,
      side: THREE.DoubleSide,
    });
    const selectFrameMat = new THREE.LineBasicMaterial({
      color: 0x3395ff,
      linewidth: 2,
    });

    const sharedBlueShellMat = new THREE.MeshPhysicalMaterial({
      color: 0x004eb8,
      roughness: 0.2,
      metalness: 0.08,
      clearcoat: 0.9,
      clearcoatRoughness: 0.12,
    });
    const sharedLipMat = new THREE.MeshPhysicalMaterial({
      color: 0x003a8c,
      roughness: 0.28,
      metalness: 0.12,
      clearcoat: 0.6,
    });
    const sharedClaspMat = new THREE.MeshStandardMaterial({
      color: 0x0b2a5b,
      roughness: 0.35,
      metalness: 0.2,
    });
    const sharedHitMat = new THREE.MeshBasicMaterial({ visible: false });
    const sharedShadowMat = new THREE.MeshBasicMaterial({
      map: softShadowTex,
      transparent: true,
      depthWrite: false,
      opacity: 0.52,
    });

    const obsidianShelfMat = new THREE.MeshStandardMaterial({
      color: 0x161f30,
      roughness: 0.35,
      metalness: 0.45,
    });
    const obsidianTrimMat = new THREE.MeshStandardMaterial({
      color: 0x0070d1,
      roughness: 0.25,
      metalness: 0.78,
    });

    let caseRigs: CaseRig[] = [];
    let shelfLights: THREE.PointLight[] = [];
    let hoveredId: string | null = null;
    let cameraTargetGoal: THREE.Vector3 | null = null;
    let cameraPosGoal: THREE.Vector3 | null = null;
    let needsCameraTween = false;

    // 360° Carousel Ring state for 'arc' (Bogen) mode
    let arcAngle = 0;
    let arcTargetAngle = 0;
    let arcDragActive = false;
    let arcPitchOffset = 0;

    const raycaster = new THREE.Raycaster();
    raycaster.layers.set(1);
    const pointer = new THREE.Vector2();

    let frameId = 0;
    let renderBusy = false;
    let renderDirty = false;
    let isDisposed = false;
    let lastTime = performance.now();

    function getArcRadius(count: number): number {
      if (count <= 1) return 0;
      return Math.min(11.5, Math.max(4.1, count * 0.58));
    }

    function computeArcPositions() {
      const count = caseRigs.length;
      if (count === 0) return;

      const radius = getArcRadius(count);
      const centerZ = count <= 1 ? 0 : -radius + 1.15;
      const focusedId = focusedIdRef.current;
      const flipped = inspectBackRef.current;
      const detailIsOpen = detailOpenRef.current;

      obsidianRingsGroup.position.set(0, 0, centerZ);

      caseRigs.forEach((rig, idx) => {
        const theta = count === 1 ? 0 : (idx / count) * Math.PI * 2 + arcAngle;
        const x = Math.sin(theta) * radius;
        const z = count === 1 ? 0.5 : Math.cos(theta) * radius + centerZ;
        const isFocused = rig.gameId === focusedId;
        const isHovered = rig.gameId === hoveredId;

        const forwardBoost = isFocused ? (detailIsOpen ? 0.72 : 0.45) : isHovered ? 0.22 : 0;
        rig.targetPos.set(
          x + Math.sin(theta) * forwardBoost,
          isFocused ? 0.2 : isHovered ? 0.1 : 0,
          z + Math.cos(theta) * forwardBoost
        );
        rig.targetRotX = 0;
        // Face outward from the ring center toward the viewer
        rig.targetRotY = theta + (isFocused && flipped ? Math.PI : 0);
        rig.targetScale = isFocused ? 1.1 : isHovered ? 1.03 : 0.96;

        const isSelected = selectedIdsRef.current.has(rig.gameId);
        const haloMat = rig.haloMesh.material as THREE.MeshBasicMaterial;
        haloMat.opacity = isSelected ? 0.95 : isFocused ? 0.88 : isHovered ? 0.45 : 0;
        rig.selectFrame.visible = isSelected;
        rig.selectBadge.visible = isSelected;
      });
    }

    function syncSelectionVisuals() {
      const selected = selectedIdsRef.current;
      const focusedId = focusedIdRef.current;
      const isWalnutTheme = themeRef.current === 'walnut';
      selectFrameMat.color.setHex(isWalnutTheme ? 0xd9b86c : 0x3395ff);
      for (const rig of caseRigs) {
        const isSel = selected.has(rig.gameId);
        rig.selectFrame.visible = isSel;
        rig.selectBadge.visible = isSel;
        const haloMat = rig.haloMesh.material as THREE.MeshBasicMaterial;
        haloMat.opacity = isSel
          ? 0.95
          : rig.gameId === focusedId
            ? 0.86
            : rig.gameId === hoveredId
              ? 0.42
              : 0;
      }
      requestRender();
    }

    function updateFocusedFromArcAngle() {
      const count = caseRigs.length;
      if (count <= 1) return;
      // Pick the case closest to front-center (theta mod 2PI == 0)
      let bestIdx = 0;
      let bestCos = -Infinity;
      for (let i = 0; i < count; i++) {
        const theta = (i / count) * Math.PI * 2 + arcAngle;
        const c = Math.cos(theta);
        if (c > bestCos) {
          bestCos = c;
          bestIdx = i;
        }
      }
      const nextId = caseRigs[bestIdx]?.gameId ?? null;
      if (nextId && nextId !== focusedIdRef.current) {
        focusedIdRef.current = nextId;
        onFocusRef.current(nextId);
      }
    }

    function syncArcToFocused() {
      const count = caseRigs.length;
      if (count <= 1) {
        arcTargetAngle = 0;
        return;
      }
      const idx = caseRigs.findIndex((r) => r.gameId === focusedIdRef.current);
      if (idx < 0) return;
      const desiredMod = -(idx / count) * Math.PI * 2;
      const diff = shortestAngleDiff(arcTargetAngle, desiredMod);
      arcTargetAngle += diff;
    }

    function afterDraw(cb: () => void) {
      const gl = renderer.getContext() as WebGL2RenderingContext;
      const sync = gl.fenceSync(gl.SYNC_GPU_COMMANDS_COMPLETE, 0);
      gl.flush();
      const poll = () => {
        if (isDisposed) return;
        const state = sync && gl.getSyncParameter(sync, gl.SYNC_STATUS);
        if (state === gl.UNSIGNALED) {
          frameId = window.setTimeout(poll, 5);
        } else {
          if (sync) gl.deleteSync(sync);
          frameId = window.setTimeout(cb, 80);
        }
      };
      frameId = window.setTimeout(poll, 5);
    }

    function stepAnimations(dt: number): boolean {
      let moving = false;
      const lambda = 8.0;

      if (layoutRef.current === 'arc') {
        const angleDiff = arcTargetAngle - arcAngle;
        if (Math.abs(angleDiff) > 0.0008) {
          arcAngle = THREE.MathUtils.damp(arcAngle, arcTargetAngle, 9.0, dt);
          computeArcPositions();
          moving = true;
        } else if (arcAngle !== arcTargetAngle) {
          arcAngle = arcTargetAngle;
          computeArcPositions();
        }
      }

      for (const rig of caseRigs) {
        const dx = rig.targetPos.x - rig.root.position.x;
        const dy = rig.targetPos.y - rig.root.position.y;
        const dz = rig.targetPos.z - rig.root.position.z;
        if (Math.abs(dx) > 0.002 || Math.abs(dy) > 0.002 || Math.abs(dz) > 0.002) {
          rig.root.position.x = THREE.MathUtils.damp(rig.root.position.x, rig.targetPos.x, lambda, dt);
          rig.root.position.y = THREE.MathUtils.damp(rig.root.position.y, rig.targetPos.y, lambda, dt);
          rig.root.position.z = THREE.MathUtils.damp(rig.root.position.z, rig.targetPos.z, lambda, dt);
          moving = true;
        } else {
          rig.root.position.copy(rig.targetPos);
        }

        const rotXDiff = rig.targetRotX - rig.root.rotation.x;
        if (Math.abs(rotXDiff) > 0.002) {
          rig.root.rotation.x = THREE.MathUtils.damp(rig.root.rotation.x, rig.targetRotX, lambda, dt);
          moving = true;
        } else {
          rig.root.rotation.x = rig.targetRotX;
        }

        const rotYDiff = shortestAngleDiff(rig.root.rotation.y, rig.targetRotY);
        if (Math.abs(rotYDiff) > 0.002) {
          rig.root.rotation.y += rotYDiff * (1 - Math.exp(-lambda * dt));
          moving = true;
        } else {
          rig.root.rotation.y = rig.targetRotY;
        }

        if (Math.abs(rig.targetScale - rig.root.scale.x) > 0.001) {
          const nextScale = THREE.MathUtils.damp(rig.root.scale.x, rig.targetScale, lambda, dt);
          rig.root.scale.setScalar(nextScale);
          moving = true;
        } else {
          rig.root.scale.setScalar(rig.targetScale);
        }
      }

      if (needsCameraTween && cameraPosGoal && cameraTargetGoal) {
        const dPos = camera.position.distanceTo(cameraPosGoal);
        const dTgt = controls.target.distanceTo(cameraTargetGoal);
        if (dPos > 0.015 || dTgt > 0.015) {
          camera.position.x = THREE.MathUtils.damp(camera.position.x, cameraPosGoal.x, 5.5, dt);
          camera.position.y = THREE.MathUtils.damp(camera.position.y, cameraPosGoal.y, 5.5, dt);
          camera.position.z = THREE.MathUtils.damp(camera.position.z, cameraPosGoal.z, 5.5, dt);
          controls.target.x = THREE.MathUtils.damp(controls.target.x, cameraTargetGoal.x, 6.0, dt);
          controls.target.y = THREE.MathUtils.damp(controls.target.y, cameraTargetGoal.y, 6.0, dt);
          controls.target.z = THREE.MathUtils.damp(controls.target.z, cameraTargetGoal.z, 6.0, dt);
          moving = true;
        } else {
          camera.position.copy(cameraPosGoal);
          controls.target.copy(cameraTargetGoal);
          needsCameraTween = false;
        }
      }

      return moving;
    }

    function requestRender() {
      if (isDisposed) return;
      if (renderBusy) {
        renderDirty = true;
        return;
      }
      renderBusy = true;
      frameId = requestAnimationFrame((now) => {
        if (isDisposed) return;
        renderDirty = false;
        const dt = Math.min(0.05, Math.max(0.001, (now - lastTime) / 1000));
        lastTime = now;

        const stillAnimating = stepAnimations(dt);
        const dampingActive = controls.enabled ? controls.update() : false;
        renderer.render(scene, camera);

        const done = () => {
          renderBusy = false;
          if (renderDirty || stillAnimating || dampingActive) {
            requestRender();
          }
        };

        if (isSoftwareGl) afterDraw(done);
        else done();
      });
    }

    const onControlStart = () => {
      needsCameraTween = false;
    };
    const onControlChange = () => {
      requestRender();
    };
    controls.addEventListener('start', onControlStart);
    controls.addEventListener('change', onControlChange);

    function clearShelves() {
      while (shelfGroup.children.length > 0) {
        const child = shelfGroup.children[0];
        shelfGroup.remove(child);
        child.traverse((obj) => {
          if ((obj as THREE.Mesh).isMesh) {
            (obj as THREE.Mesh).geometry?.dispose();
          }
        });
      }
      for (const l of shelfLights) {
        scene.remove(l);
      }
      shelfLights = [];
    }

    function applyTheme() {
      const isWalnut = themeRef.current === 'walnut';
      if (isWalnut) {
        scene.background = new THREE.Color(0xd2c4b0);
        scene.fog = new THREE.FogExp2(0xd2c4b0, 0.0085);

        hemiLight.color.setHex(0xfff6e8);
        hemiLight.groundColor.setHex(0x6d503a);
        hemiLight.intensity = 1.25;

        // Warm sunlit window light entering from the right-front-high side
        keyLight.color.setHex(0xfff2dd);
        keyLight.intensity = 2.6;
        keyLight.position.set(11.5, 9.5, 9.0);

        rimLight.color.setHex(0xe8c996);
        rimLight.intensity = 0.95;

        floorMat.map = travertineTexture;
        floorMat.color.setHex(0xc4b39f);
        floorMat.roughness = 0.58;
        floorMat.metalness = 0.04;
        floorMat.needsUpdate = true;

        obsidianRingsGroup.visible = false;
        walnutRoomGroup.visible = true;
      } else {
        scene.background = new THREE.Color(0x090d15);
        scene.fog = new THREE.FogExp2(0x090d15, 0.025);

        hemiLight.color.setHex(0x88b4ff);
        hemiLight.groundColor.setHex(0x0b101b);
        hemiLight.intensity = 0.78;

        keyLight.color.setHex(0xfff1de);
        keyLight.intensity = 2.1;
        keyLight.position.set(5.5, 9.5, 7.5);

        rimLight.color.setHex(0x2e8cf6);
        rimLight.intensity = 1.4;

        floorMat.map = null;
        floorMat.color.setHex(0x0c121e);
        floorMat.roughness = 0.28;
        floorMat.metalness = 0.35;
        floorMat.needsUpdate = true;

        obsidianRingsGroup.visible = true;
        walnutRoomGroup.visible = false;
      }

      updateTargets(true);
    }

    function updateTargets(focusCamera = false) {
      const count = caseRigs.length;
      const mode = layoutRef.current;
      const focusedId = focusedIdRef.current;
      const flipped = inspectBackRef.current;
      const detailIsOpen = detailOpenRef.current;
      const isWalnut = themeRef.current === 'walnut';

      // In 'arc' mode we use direct 360° carousel rotation on drag/wheel instead of OrbitControls
      controls.enabled = mode !== 'arc';

      clearShelves();

      if (count === 0) {
        requestRender();
        return;
      }

      if (mode === 'arc') {
        obsidianRingsGroup.visible = !isWalnut;
        syncArcToFocused();
        computeArcPositions();

        if (focusCamera) {
          cameraTargetGoal = new THREE.Vector3(
            detailIsOpen ? 0.65 : 0,
            1.02,
            0.3
          );
          cameraPosGoal = new THREE.Vector3(
            detailIsOpen ? 0.45 : 0,
            2.1 + arcPitchOffset,
            detailIsOpen ? 5.65 : 6.45
          );
          needsCameraTween = true;
        }
      } else if (mode === 'shelf') {
        obsidianRingsGroup.position.set(0, 0, 0);
        if (isWalnut) {
          const bays = 3;
          const slotsPerBay = 3;
          const totalSlotsPerTier = bays * slotsPerBay;
          const tiers = Math.max(4, Math.ceil(count / totalSlotsPerTier));
          const bayWidth = 5.45;
          const tierHeight = 2.02;
          const baseHeight = 0.92;
          const cabinetDepth = 1.32;
          const dividerThick = 0.16;
          const leftGableThick = 0.24;
          const shelfThick = 0.14;
          const crownHeight = 0.72;
          const totalW = bays * bayWidth + leftGableThick + bays * dividerThick;
          const totalH = baseHeight + tiers * tierHeight + crownHeight;
          const backZ = -cabinetDepth / 2 + 0.06;

          const getBayLeftX = (bayIdx: number) =>
            -totalW / 2 + leftGableThick + bayIdx * (bayWidth + dividerThick);

          const cabBack = new THREE.Mesh(
            new THREE.BoxGeometry(totalW, totalH, 0.12),
            walnutInnerBackMat
          );
          cabBack.position.set(0, totalH / 2, -cabinetDepth / 2);
          cabBack.receiveShadow = true;
          shelfGroup.add(cabBack);

          // Flush walnut lower drawer base with recessed shadow reveals
          const toeKick = new THREE.Mesh(
            new THREE.BoxGeometry(totalW - 0.1, 0.14, cabinetDepth - 0.14),
            walnutInnerBackMat
          );
          toeKick.position.set(0, 0.07, -0.05);
          shelfGroup.add(toeKick);

          const drawerBase = new THREE.Mesh(
            new THREE.BoxGeometry(totalW, baseHeight - 0.12, cabinetDepth),
            walnutCabinetMat
          );
          drawerBase.position.set(0, 0.12 + (baseHeight - 0.12) / 2, 0);
          drawerBase.receiveShadow = true;
          drawerBase.castShadow = true;
          shelfGroup.add(drawerBase);

          for (let b = 0; b < bays; b++) {
            const bx = getBayLeftX(b) + bayWidth / 2;
            const drawerFront = new THREE.Mesh(
              new THREE.BoxGeometry(bayWidth - 0.1, baseHeight - 0.26, 0.045),
              walnutCabinetMat
            );
            drawerFront.position.set(bx, 0.12 + (baseHeight - 0.12) / 2, cabinetDepth / 2 + 0.015);
            shelfGroup.add(drawerFront);
          }

          // Tall solid top crown fascia/valance closing the top edge under the header
          const crown = new THREE.Mesh(
            new THREE.BoxGeometry(totalW + 0.22, crownHeight, cabinetDepth + 0.28),
            walnutCabinetMat
          );
          crown.position.set(0, totalH - crownHeight / 2, 0.11);
          crown.castShadow = true;
          shelfGroup.add(crown);

          // Vertical dividers; left-most gable (b === 0) extends noticeably forward like the screenshot
          for (let b = 0; b <= bays; b++) {
            const isLeftGable = b === 0;
            const panelThick = isLeftGable ? leftGableThick : dividerThick;
            const panelDepth = isLeftGable ? cabinetDepth + 0.72 : cabinetDepth + 0.04;
            const vx = isLeftGable
              ? -totalW / 2 + leftGableThick / 2
              : getBayLeftX(b - 1) + bayWidth + dividerThick / 2;
            const vPanel = new THREE.Mesh(
              new THREE.BoxGeometry(panelThick, totalH, panelDepth),
              isLeftGable ? walnutSideSlabMat : walnutCabinetMat
            );
            vPanel.position.set(vx, totalH / 2, isLeftGable ? 0.34 : 0.01);
            vPanel.castShadow = true;
            vPanel.receiveShadow = true;
            shelfGroup.add(vPanel);
          }

          const puckGeo = new THREE.CylinderGeometry(0.115, 0.115, 0.025, 16);
          const lensGeo = new THREE.CylinderGeometry(0.085, 0.085, 0.028, 16);

          // Count how many real hero games land in each (tierFromBottom, bay)
          const occupiedPerBay = new Map<string, number>();
          caseRigs.forEach((_, idx) => {
            const tierFromTop = Math.floor(idx / totalSlotsPerTier);
            const inTierIdx = idx % totalSlotsPerTier;
            const bayIdx = Math.floor(inTierIdx / slotsPerBay);
            const key = `${tierFromTop}_${bayIdx}`;
            occupiedPerBay.set(key, (occupiedPerBay.get(key) || 0) + 1);
          });

          for (let t = 0; t <= tiers; t++) {
            const yShelf = baseHeight + t * tierHeight;
            const plank = new THREE.Mesh(
              new THREE.BoxGeometry(totalW - 0.04, shelfThick, cabinetDepth),
              walnutCabinetMat
            );
            plank.position.set(0, yShelf - shelfThick / 2, 0);
            plank.castShadow = true;
            plank.receiveShadow = true;
            shelfGroup.add(plank);

            // Recessed brushed-brass puck downlights + soft warm glow pools under every shelf (including crown!)
            if (t > 0) {
              for (let b = 0; b < bays; b++) {
                const bx = getBayLeftX(b) + bayWidth / 2;
                [-1.35, 1.35].forEach((offset) => {
                  const bezel = new THREE.Mesh(puckGeo, brassBezelMat);
                  bezel.position.set(bx + offset, yShelf - shelfThick - 0.006, 0.24);
                  shelfGroup.add(bezel);

                  const lens = new THREE.Mesh(lensGeo, puckGlowMat);
                  lens.position.set(bx + offset, yShelf - shelfThick - 0.008, 0.24);
                  shelfGroup.add(lens);

                  const glow = new THREE.Mesh(spotlightConeGeo, spotlightConeMat);
                  glow.position.set(bx + offset, yShelf - shelfThick - 0.78, backZ + 0.02);
                  shelfGroup.add(glow);
                });

                if (!isSoftwareGl && shelfLights.length < 6 && t >= tiers - 2) {
                  const spot = new THREE.PointLight(0xffe1b3, 1.55, 5.0, 1.65);
                  spot.position.set(bx, yShelf - shelfThick - 0.18, 0.65);
                  scene.add(spot);
                  shelfLights.push(spot);
                }
              }
            }

            if (t < tiers) {
              const tierFromTop = tiers - 1 - t;
              for (let b = 0; b < bays; b++) {
                const bayLeft = getBayLeftX(b);
                const occupied = occupiedPerBay.get(`${tierFromTop}_${b}`) || 0;
                // Signature screenshot rhythm: dense standing PS4 spines on the left + angled hero covers on the right
                const spineCount = occupied === 0 ? 36 : 10;
                shelfGroup.add(
                  createFillerSpineRow(spineCount, bayLeft + 0.16, yShelf, -0.02, t * 11 + b * 5)
                );
              }
            }
          }

          // Mirror real game covers softly onto the recessed left wing display cases
          wingCoverMatList.forEach((mat, i) => {
            const sampleRig = caseRigs[i % Math.max(1, caseRigs.length)];
            if (sampleRig) {
              const frontMesh = sampleRig.root.children.find(
                (ch) => (ch as THREE.Mesh).isMesh && (ch as THREE.Mesh).position.z > 0.06
              ) as THREE.Mesh | undefined;
              const frontMat = frontMesh?.material as THREE.MeshStandardMaterial | undefined;
              if (frontMat?.map && mat.map !== frontMat.map) {
                mat.map = frontMat.map;
                mat.color.setHex(0xffffff);
                mat.needsUpdate = true;
              }
            }
          });

          caseRigs.forEach((rig, idx) => {
            const tierFromTop = Math.floor(idx / totalSlotsPerTier);
            const inTierIdx = idx % totalSlotsPerTier;
            const bayIdx = Math.floor(inTierIdx / slotsPerBay);
            const slotInBay = inTierIdx % slotsPerBay;

            const bayLeft = getBayLeftX(bayIdx);
            const yShelf = baseHeight + (tiers - 1 - tierFromTop) * tierHeight;
            // Tightly shingled 3 hero cases filling center-to-right of every bay beside the standing spine block
            const x = bayLeft + 2.15 + slotInBay * 1.24;
            const zBase = 0.04 + slotInBay * 0.05;

            const isFocused = rig.gameId === focusedId;
            const isHovered = rig.gameId === hoveredId;

            rig.targetPos.set(
              x,
              yShelf + (isFocused ? 0.08 : 0),
              isFocused ? (detailIsOpen ? 1.15 : 0.72) : isHovered ? 0.36 : zBase
            );
            rig.targetRotX = isFocused ? 0 : -0.075;
            // Face gently left toward the 3/4 viewer camera so covers look crisp & sunlit
            rig.targetRotY = isFocused && flipped ? Math.PI : isFocused ? -0.14 : -0.28;
            rig.targetScale = isFocused ? 1.07 : isHovered ? 1.02 : 0.91;

            const haloMat = rig.haloMesh.material as THREE.MeshBasicMaterial;
            haloMat.opacity = isFocused ? 0.85 : isHovered ? 0.4 : 0;
          });

          if (focusCamera) {
            const sel = focusedId ? caseRigs.find((r) => r.gameId === focusedId) : null;
            if (detailIsOpen && sel) {
              _vec3A.copy(sel.targetPos);
              cameraTargetGoal = new THREE.Vector3(_vec3A.x + 0.35, _vec3A.y + 0.88, _vec3A.z);
              cameraPosGoal = new THREE.Vector3(_vec3A.x - 0.15, _vec3A.y + 1.05, _vec3A.z + 3.85);
              needsCameraTween = true;
            } else {
              // Exact 3/4 diagonal architectural framing from the screenshot:
              // left wing visible (~22%), protruding left gable, 3 glowing bays sweeping right, sunlit wall edge
              const midY = baseHeight + Math.min(tiers, 4) * tierHeight * 0.56;
              cameraTargetGoal = new THREE.Vector3(-0.35, midY - 0.2, -0.35);
              cameraPosGoal = new THREE.Vector3(
                -8.65,
                midY + 0.22,
                Math.max(10.8, tiers * 1.9 + 3.1)
              );
              needsCameraTween = true;
            }
          }
        } else {
          const perRow = getGalleryGridColumns(count, 'shelf', 'obsidian');
          const rows = Math.ceil(count / perRow);
          const colSpacing = 1.72;
          const rowSpacing = 2.25;
          const shelfDepth = 1.1;

          for (let r = 0; r < rows; r++) {
            const yBase = (rows - 1 - r) * rowSpacing;
            const plankW = perRow * colSpacing + 1.2;
            const plank = new THREE.Mesh(
              new THREE.BoxGeometry(plankW, 0.12, shelfDepth),
              obsidianShelfMat
            );
            plank.position.set(0, yBase - 0.06, -0.08);
            plank.receiveShadow = true;
            plank.castShadow = true;
            shelfGroup.add(plank);

            const trim = new THREE.Mesh(
              new THREE.BoxGeometry(plankW + 0.02, 0.025, 0.03),
              obsidianTrimMat
            );
            trim.position.set(0, yBase - 0.015, shelfDepth / 2 - 0.07);
            shelfGroup.add(trim);
          }

          caseRigs.forEach((rig, idx) => {
            const rowIdx = Math.floor(idx / perRow);
            const colIdx = idx % perRow;
            const itemsInThisRow = rowIdx === rows - 1 ? count - rowIdx * perRow : perRow;
            const x = (colIdx - (itemsInThisRow - 1) / 2) * colSpacing;
            const y = (rows - 1 - rowIdx) * rowSpacing;
            const isFocused = rig.gameId === focusedId;
            const isHovered = rig.gameId === hoveredId;

            rig.targetPos.set(
              x,
              y + (isFocused ? 0.12 : 0),
              isFocused ? (detailIsOpen ? 0.82 : 0.45) : isHovered ? 0.25 : 0
            );
            rig.targetRotX = 0;
            rig.targetRotY = isFocused && flipped ? Math.PI : isFocused ? 0 : -0.14;
            rig.targetScale = isFocused ? 1.08 : isHovered ? 1.03 : 1;

            const haloMat = rig.haloMesh.material as THREE.MeshBasicMaterial;
            haloMat.opacity = isFocused ? 0.85 : isHovered ? 0.45 : 0;
          });

          if (focusCamera) {
            const sel = focusedId ? caseRigs.find((r) => r.gameId === focusedId) : null;
            if (detailIsOpen && sel) {
              _vec3A.copy(sel.targetPos);
              cameraTargetGoal = new THREE.Vector3(_vec3A.x + 0.35, _vec3A.y + 0.9, _vec3A.z);
              cameraPosGoal = new THREE.Vector3(_vec3A.x + 0.2, _vec3A.y + 1.15, _vec3A.z + 4.1);
              needsCameraTween = true;
            } else {
              const midY = ((rows - 1) * rowSpacing) / 2 + 0.85;
              const focusBiasX = sel ? sel.targetPos.x * 0.35 : 0;
              const focusBiasY = sel
                ? THREE.MathUtils.lerp(midY, sel.targetPos.y + 0.85, 0.5)
                : midY;
              cameraTargetGoal = new THREE.Vector3(focusBiasX, focusBiasY, 0);
              cameraPosGoal = new THREE.Vector3(
                focusBiasX,
                focusBiasY + 0.45,
                Math.max(7.2, rows * 2.65 + perRow * 0.85)
              );
              needsCameraTween = true;
            }
          }
        }
      } else {
        // 'wall' layout
        obsidianRingsGroup.position.set(0, 0, 0);
        const cols = getGalleryGridColumns(count, 'wall', themeRef.current);
        const rows = Math.ceil(count / cols);
        const colSpacing = 1.95;
        const rowSpacing = 2.28;

        caseRigs.forEach((rig, idx) => {
          const r = Math.floor(idx / cols);
          const c = idx % cols;
          const itemsInRow = r === rows - 1 ? count - r * cols : cols;
          const x = (c - (itemsInRow - 1) / 2) * colSpacing;
          const y = 0.2 + (rows - 1 - r) * rowSpacing;
          const isFocused = rig.gameId === focusedId;
          const isHovered = rig.gameId === hoveredId;

          rig.targetPos.set(
            x,
            y,
            isFocused ? (detailIsOpen ? 1.15 : 0.62) : isHovered ? 0.35 : 0
          );
          rig.targetRotX = 0;
          rig.targetRotY = isFocused && flipped ? Math.PI : 0;
          rig.targetScale = isFocused ? 1.12 : isHovered ? 1.04 : 1;

          const haloMat = rig.haloMesh.material as THREE.MeshBasicMaterial;
          haloMat.opacity = isFocused ? 0.85 : isHovered ? 0.45 : 0;
        });

        if (focusCamera) {
          if (detailIsOpen && focusedId) {
            const sel = caseRigs.find((r) => r.gameId === focusedId);
            if (sel) {
              _vec3A.copy(sel.targetPos);
              cameraTargetGoal = new THREE.Vector3(_vec3A.x + 0.35, _vec3A.y + 0.88, _vec3A.z);
              cameraPosGoal = new THREE.Vector3(_vec3A.x + 0.2, _vec3A.y + 1.1, _vec3A.z + 4.15);
              needsCameraTween = true;
            }
          } else {
            const midY = 0.2 + ((rows - 1) * rowSpacing) / 2 + 0.85;
            cameraTargetGoal = new THREE.Vector3(0, midY, 0);
            cameraPosGoal = new THREE.Vector3(0, midY + 0.3, Math.max(7.5, rows * 2.7 + cols * 0.9));
            needsCameraTween = true;
          }
        }
      }

      syncSelectionVisuals();
      requestRender();
    }

    function spinArcBySteps(deltaSteps: number) {
      const count = caseRigs.length;
      if (count <= 1) return;
      const curIdx = Math.max(
        0,
        caseRigs.findIndex((r) => r.gameId === focusedIdRef.current)
      );
      const nextIdx = (curIdx + deltaSteps + count * 10) % count;
      const nextId = caseRigs[nextIdx].gameId;
      focusedIdRef.current = nextId;
      onFocusRef.current(nextId);

      // Rotate continuously in the requested direction rather than snapping backwards
      const stepRad = (Math.PI * 2) / count;
      arcTargetAngle -= deltaSteps * stepRad;
      computeArcPositions();
      requestRender();
    }

    function disposeCases() {
      for (const rig of caseRigs) {
        casesGroup.remove(rig.root);
        rig.disposables.textures.forEach((t) => t.dispose());
        rig.disposables.materials.forEach((m) => m.dispose());
        rig.disposables.geometries.forEach((g) => g.dispose());
      }
      caseRigs = [];
    }

    function getCaseRenderKey(game: Ps4Game): string {
      const front = game.coverUrl
        ? `${game.coverUrl.length}:${game.coverUrl.slice(0, 32)}:${game.coverUrl.slice(-20)}`
        : '';
      const back = game.backCoverUrl
        ? `${game.backCoverUrl.length}:${game.backCoverUrl.slice(0, 32)}:${game.backCoverUrl.slice(-20)}`
        : '';
      return `${game.id}|${game.title}|${front}|${back}|${game.cusaId}|${game.description.slice(0, 24)}|${game.accentColor}|${game.uskRating}|${game.region}`;
    }

    function disposeSingleRig(rig: CaseRig) {
      casesGroup.remove(rig.root);
      rig.disposables.textures.forEach((t) => t.dispose());
      rig.disposables.materials.forEach((m) => m.dispose());
      rig.disposables.geometries.forEach((g) => g.dispose());
    }

    function rebuildCases() {
      const existingById = new Map<string, CaseRig>();
      for (const r of caseRigs) {
        existingById.set(r.gameId, r);
      }

      const list = gamesRef.current;
      const nextRigs: CaseRig[] = [];
      const reusedIds = new Set<string>();

      for (const game of list) {
        const renderKey = getCaseRenderKey(game);
        const existing = existingById.get(game.id);
        if (existing && existing.renderKey === renderKey) {
          reusedIds.add(game.id);
          nextRigs.push(existing);
          continue;
        }

        const root = new THREE.Group();
        if (existing) {
          root.position.copy(existing.root.position);
          root.rotation.copy(existing.root.rotation);
          root.scale.copy(existing.root.scale);
        }

        const frontTex = createFrontCoverTexture(game, maxAniso, () => requestRender());
        const backTex = createBackCoverTexture(game, maxAniso, () => requestRender());
        const spineTex = createSpineTexture(game, maxAniso);

        const frontMat = new THREE.MeshPhysicalMaterial({
          map: frontTex,
          roughness: 0.18,
          metalness: 0.02,
          clearcoat: 0.95,
          clearcoatRoughness: 0.08,
        });
        const backMat = new THREE.MeshPhysicalMaterial({
          map: backTex,
          roughness: 0.22,
          metalness: 0.02,
          clearcoat: 0.85,
          clearcoatRoughness: 0.12,
        });
        const spineMat = new THREE.MeshPhysicalMaterial({
          map: spineTex,
          roughness: 0.2,
          metalness: 0.04,
          clearcoat: 0.85,
        });

        const shellMesh = new THREE.Mesh(shellGeo, sharedBlueShellMat);
        shellMesh.position.y = caseH / 2;
        shellMesh.castShadow = true;
        shellMesh.receiveShadow = true;
        root.add(shellMesh);

        const topLip = new THREE.Mesh(topLipGeo, sharedLipMat);
        topLip.position.y = caseH - 0.01;
        root.add(topLip);

        const bottomLip = new THREE.Mesh(topLipGeo, sharedLipMat);
        bottomLip.position.y = 0.01;
        root.add(bottomLip);

        const clasp = new THREE.Mesh(claspGeo, sharedClaspMat);
        clasp.position.set(caseW / 2 + 0.004, caseH / 2, 0);
        root.add(clasp);

        const frontMesh = new THREE.Mesh(frontGeo, frontMat);
        frontMesh.position.set(0, caseH / 2, caseD / 2 + 0.003);
        root.add(frontMesh);

        const backMesh = new THREE.Mesh(frontGeo, backMat);
        backMesh.position.set(0, caseH / 2, -caseD / 2 - 0.003);
        backMesh.rotation.y = Math.PI;
        root.add(backMesh);

        const spineMesh = new THREE.Mesh(spineGeo, spineMat);
        spineMesh.position.set(-caseW / 2 - 0.003, caseH / 2, 0);
        spineMesh.rotation.y = -Math.PI / 2;
        root.add(spineMesh);

        const contactShadow = new THREE.Mesh(shadowGeo, sharedShadowMat);
        contactShadow.rotation.x = -Math.PI / 2;
        contactShadow.position.y = 0.008;
        root.add(contactShadow);

        const accentColor = new THREE.Color(game.accentColor || '#3395ff');
        const haloMat = new THREE.MeshBasicMaterial({
          color: accentColor,
          transparent: true,
          opacity: 0,
          side: THREE.DoubleSide,
          depthWrite: false,
        });
        const haloMesh = new THREE.Mesh(haloGeo, haloMat);
        haloMesh.rotation.x = -Math.PI / 2;
        haloMesh.position.y = 0.012;
        root.add(haloMesh);

        const isInitiallySelected = selectedIdsRef.current.has(game.id);
        const selectFrame = new THREE.LineSegments(selectOutlineEdgesGeo, selectFrameMat);
        selectFrame.position.y = caseH / 2;
        selectFrame.visible = isInitiallySelected;
        root.add(selectFrame);

        const selectBadge = new THREE.Mesh(selectBadgeGeo, selectBadgeMat);
        selectBadge.position.set(caseW / 2 - 0.16, caseH - 0.18, caseD / 2 + 0.045);
        selectBadge.renderOrder = 10;
        selectBadge.visible = isInitiallySelected;
        root.add(selectBadge);

        const hitMesh = new THREE.Mesh(hitGeo, sharedHitMat);
        hitMesh.position.y = caseH / 2;
        hitMesh.layers.set(1);
        hitMesh.userData.gameId = game.id;
        root.add(hitMesh);

        casesGroup.add(root);

        nextRigs.push({
          gameId: game.id,
          renderKey,
          root,
          hitMesh,
          haloMesh,
          selectFrame,
          selectBadge,
          targetPos: new THREE.Vector3(),
          targetRotX: 0,
          targetRotY: 0,
          targetScale: 1,
          disposables: {
            textures: [frontTex, backTex, spineTex],
            materials: [frontMat, backMat, spineMat, haloMat],
            geometries: [],
          },
        });
      }

      // Dispose only cases that were removed or changed
      for (const old of caseRigs) {
        if (!reusedIds.has(old.gameId)) {
          disposeSingleRig(old);
        }
      }
      caseRigs = nextRigs;

      syncSelectionVisuals();
      updateTargets(false);
    }

    let pointerDownX = 0;
    let pointerDownY = 0;
    let lastDragX = 0;
    let lastDragY = 0;
    let lastHoverTime = 0;
    let wheelTimer: number | null = null;

    const getHitGameId = (clientX: number, clientY: number): string | null => {
      const rect = renderer.domElement.getBoundingClientRect();
      pointer.x = ((clientX - rect.left) / rect.width) * 2 - 1;
      pointer.y = -((clientY - rect.top) / rect.height) * 2 + 1;
      raycaster.setFromCamera(pointer, camera);
      const hitMeshes = caseRigs.map((r) => r.hitMesh);
      const hits = raycaster.intersectObjects(hitMeshes, false);
      if (hits.length > 0) {
        return String(hits[0].object.userData.gameId || '') || null;
      }
      return null;
    };

    const onPointerDown = (e: PointerEvent) => {
      pointerDownX = e.clientX;
      pointerDownY = e.clientY;
      lastDragX = e.clientX;
      lastDragY = e.clientY;
      if (layoutRef.current === 'arc' && e.button === 0) {
        arcDragActive = true;
        renderer.domElement.style.cursor = 'grabbing';
      }
    };

    const onPointerUp = (e: PointerEvent) => {
      const wasDragging = arcDragActive;
      arcDragActive = false;

      const dist = Math.hypot(e.clientX - pointerDownX, e.clientY - pointerDownY);
      if (dist <= 6) {
        const hitId = getHitGameId(e.clientX, e.clientY);
        if (hitId) {
          if (multiSelectModeRef.current || e.shiftKey || e.ctrlKey || e.metaKey) {
            onFocusRef.current(hitId);
            onToggleSelectRef.current(hitId);
          } else {
            onOpenDetailRef.current(hitId);
          }
        }
      } else if (wasDragging && layoutRef.current === 'arc') {
        // Snap smoothly to nearest game after spinning the carousel ring
        updateFocusedFromArcAngle();
        syncArcToFocused();
        computeArcPositions();
        requestRender();
      }
    };

    const onPointerMove = (e: PointerEvent) => {
      if (arcDragActive && layoutRef.current === 'arc') {
        const dx = e.clientX - lastDragX;
        const dy = e.clientY - lastDragY;
        lastDragX = e.clientX;
        lastDragY = e.clientY;

        arcTargetAngle += dx * 0.0055;
        arcAngle = arcTargetAngle;

        if (Math.abs(dy) > 0) {
          arcPitchOffset = THREE.MathUtils.clamp(arcPitchOffset + dy * 0.008, -0.75, 1.85);
          cameraPosGoal = new THREE.Vector3(
            detailOpenRef.current ? 0.45 : 0,
            2.1 + arcPitchOffset,
            detailOpenRef.current ? 5.65 : 6.45
          );
          needsCameraTween = true;
        }

        updateFocusedFromArcAngle();
        computeArcPositions();
        requestRender();
        return;
      }

      const now = performance.now();
      if (now - lastHoverTime < 45) return;
      lastHoverTime = now;

      const hitId = getHitGameId(e.clientX, e.clientY);
      if (hitId !== hoveredId) {
        hoveredId = hitId;
        renderer.domElement.style.cursor = hitId ? 'pointer' : 'grab';
        const matched = hitId ? gamesRef.current.find((g) => g.id === hitId) ?? null : null;
        setHoveredGame(matched);
        updateTargets(false);
      }
    };

    const onPointerLeave = () => {
      if (arcDragActive && layoutRef.current === 'arc') {
        arcDragActive = false;
        syncArcToFocused();
        computeArcPositions();
      }
      if (hoveredId !== null) {
        hoveredId = null;
        renderer.domElement.style.cursor = 'grab';
        setHoveredGame(null);
        updateTargets(false);
      }
    };

    const onWheel = (e: WheelEvent) => {
      if (layoutRef.current !== 'arc') return;
      e.preventDefault();
      const delta = Math.abs(e.deltaX) > Math.abs(e.deltaY) ? e.deltaX : e.deltaY;
      arcTargetAngle -= delta * 0.0022;
      updateFocusedFromArcAngle();
      computeArcPositions();
      requestRender();

      if (wheelTimer) window.clearTimeout(wheelTimer);
      wheelTimer = window.setTimeout(() => {
        syncArcToFocused();
        computeArcPositions();
        requestRender();
      }, 140);
    };

    renderer.domElement.addEventListener('pointerdown', onPointerDown);
    renderer.domElement.addEventListener('pointerup', onPointerUp);
    renderer.domElement.addEventListener('pointermove', onPointerMove);
    renderer.domElement.addEventListener('pointerleave', onPointerLeave);
    renderer.domElement.addEventListener('wheel', onWheel, { passive: false });

    const onResize = () => {
      if (!container || isDisposed) return;
      const w = container.clientWidth || 1200;
      const h = Math.max(1, container.clientHeight || 720);
      camera.aspect = w / h;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h);
      requestRender();
    };

    const resizeObserver = new ResizeObserver(onResize);
    resizeObserver.observe(container);

    sceneApiRef.current = {
      rebuildCases,
      updateTargets,
      syncSelectionVisuals,
      applyTheme,
      spinArcBySteps,
      syncArcToFocused,
      requestRender,
    };

    applyTheme();
    rebuildCases();
    updateTargets(true);

    if (!isSoftwareGl) {
      renderer.compile(scene, camera);
    }
    requestRender();

    return () => {
      isDisposed = true;
      cancelAnimationFrame(frameId);
      clearTimeout(frameId);
      if (wheelTimer) clearTimeout(wheelTimer);
      resizeObserver.disconnect();
      controls.removeEventListener('start', onControlStart);
      controls.removeEventListener('change', onControlChange);
      controls.dispose();
      renderer.domElement.removeEventListener('pointerdown', onPointerDown);
      renderer.domElement.removeEventListener('pointerup', onPointerUp);
      renderer.domElement.removeEventListener('pointermove', onPointerMove);
      renderer.domElement.removeEventListener('pointerleave', onPointerLeave);
      renderer.domElement.removeEventListener('wheel', onWheel);
      renderer.domElement.removeEventListener('webglcontextlost', handleContextLost);
      renderer.domElement.removeEventListener('webglcontextrestored', handleContextRestored);

      disposeCases();
      clearShelves();
      shellGeo.dispose();
      frontGeo.dispose();
      spineGeo.dispose();
      topLipGeo.dispose();
      claspGeo.dispose();
      hitGeo.dispose();
      shadowGeo.dispose();
      haloGeo.dispose();
      selectOutlineEdgesGeo.dispose();
      selectBadgeGeo.dispose();
      selectBadgeTex.dispose();
      selectBadgeMat.dispose();
      selectFrameMat.dispose();
      floorGeo.dispose();
      sharedBlueShellMat.dispose();
      sharedLipMat.dispose();
      sharedClaspMat.dispose();
      sharedHitMat.dispose();
      sharedShadowMat.dispose();
      floorMat.dispose();
      wallMat.dispose();
      rightSunlitWallMat.dispose();
      ceilingMat.dispose();
      benchMat.dispose();
      walnutCabinetMat.dispose();
      walnutSideSlabMat.dispose();
      walnutInnerBackMat.dispose();
      brassBezelMat.dispose();
      puckGlowMat.dispose();
      spotlightConeMat.dispose();
      spotlightConeGeo.dispose();
      spotlightGlowTex.dispose();
      spineFillerCaseMat.dispose();
      spineFillerHeaderMat.dispose();
      spineLabelMats.forEach((m) => m.dispose());
      spineTextStripLightMat.dispose();
      spineTextStripDarkMat.dispose();
      fillerBodyGeo.dispose();
      fillerLabelGeo.dispose();
      fillerHeadGeo.dispose();
      fillerLogoGeo.dispose();
      wingCoverMatList.forEach((m) => m.dispose());
      obsidianShelfMat.dispose();
      obsidianTrimMat.dispose();
      ringMat.dispose();
      walnutTexture.dispose();
      travertineTexture.dispose();
      softShadowTex.dispose();
      envTex.dispose();
      renderer.dispose();
      sceneApiRef.current = null;
    };
  }, []);

  useEffect(() => {
    sceneApiRef.current?.rebuildCases();
  }, [gamesSignature]);

  useEffect(() => {
    sceneApiRef.current?.updateTargets(true);
  }, [focusedGameId, detailOpen, layout, inspectBack]);

  useEffect(() => {
    sceneApiRef.current?.applyTheme();
    sceneApiRef.current?.syncSelectionVisuals();
  }, [theme]);

  useEffect(() => {
    sceneApiRef.current?.syncSelectionVisuals();
    if (selectedGameIds.length === 0) {
      setConfirmBulkDelete(false);
    }
  }, [selectedGameIds]);

  const isWalnut = theme === 'walnut';
  const activeDisplayGame = hoveredGame || focusedGame;
  const selectedSet = useMemo(() => new Set(selectedGameIds), [selectedGameIds]);
  const selectedCount = selectedGameIds.length;
  const selectedTotalBytes = useMemo(
    () => games.filter((g) => selectedSet.has(g.id)).reduce((acc, g) => acc + g.fileSizeBytes, 0),
    [games, selectedSet]
  );
  const allVisibleSelected = games.length > 0 && games.every((g) => selectedSet.has(g.id));

  return (
    <div
      className={`relative w-full h-full overflow-hidden select-none ${
        isWalnut ? 'bg-[#cabca8]' : 'bg-[#090d15]'
      }`}
    >
      {!webglUnavailable ? (
        <div ref={mountRef} className="w-full h-full" />
      ) : (
        <div className="w-full h-full overflow-y-auto p-8 pb-40 bg-[#090d15]">
          <div className="max-w-6xl mx-auto grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-6">
            {games.map((g) => {
              const isSelected = selectedSet.has(g.id);
              return (
              <button
                key={g.id}
                type="button"
                onClick={(e) => {
                  if (multiSelectMode || e.shiftKey || e.ctrlKey || e.metaKey) {
                    onToggleSelectGame(g.id);
                  } else {
                    onOpenGameDetail(g.id);
                  }
                }}
                className={`relative group text-left rounded-lg overflow-hidden bg-slate-900 border transition-colors ${
                  isSelected
                    ? 'border-[#3395FF] ring-2 ring-[#3395FF]/40'
                    : focusedGameId === g.id
                      ? 'border-[#3395FF]'
                      : 'border-white/10 hover:border-[#3395FF]'
                }`}
              >
                {(multiSelectMode || isSelected) && (
                  <span
                    className={`absolute top-2 right-2 z-10 w-6 h-6 rounded-full border flex items-center justify-center ${
                      isSelected
                        ? 'bg-[#0070D1] border-white text-white'
                        : 'bg-black/60 border-white/50 text-transparent'
                    }`}
                  >
                    <Check className="w-3.5 h-3.5" />
                  </span>
                )}
                <div className="aspect-[3/4] bg-slate-950 overflow-hidden">
                  {g.coverUrl ? (
                    <img
                      src={resolveRenderableCoverUrl(g.coverUrl)}
                      alt={g.title}
                      referrerPolicy="no-referrer"
                      className="w-full h-full object-cover"
                    />
                  ) : (
                    <div className="w-full h-full flex flex-col items-center justify-center p-4 text-center">
                      <Disc className="w-8 h-8 text-slate-500 mb-2" />
                      <span className="text-xs text-slate-300 font-medium">{g.title}</span>
                    </div>
                  )}
                </div>
                <div className="p-3">
                  <p className="text-sm font-semibold text-white truncate">{g.title}</p>
                  <p className="text-xs text-slate-400 font-mono mt-0.5 tabular-nums">
                    {g.cusaId || 'PS4'} · {formatBytes(g.fileSizeBytes)}
                  </p>
                </div>
              </button>
              );
            })}
          </div>
        </div>
      )}

      {games.length === 0 && (
        <div className="pointer-events-none absolute inset-0 flex items-center justify-center p-6">
          <div className="pointer-events-auto max-w-md w-full rounded-xl bg-[#111827]/95 border border-white/10 p-6 text-center shadow-2xl">
            <Disc className="w-9 h-9 text-[#3395FF] mx-auto mb-3" />
            <h2 className="font-display text-xl font-semibold text-white">
              Keine Spiele in dieser Ansicht
            </h2>
            <p className="mt-2 text-sm text-slate-300 leading-relaxed">
              Passe deine Suche oder Laufwerksfilter an, oder lies direkt einen Ordner mit PS4-Downloads von deiner Festplatte ein.
            </p>
            <button
              type="button"
              onClick={onOpenScanModal}
              className="mt-5 px-4 py-2 rounded-lg bg-[#0070D1] hover:bg-[#1982e0] text-white text-sm font-medium transition-colors"
            >
              Ordner scannen
            </button>
          </div>
        </div>
      )}

      {/* Top-Left Active / Focused Game HUD & Controls */}
      {activeDisplayGame && (
        <div className="absolute top-5 left-6 z-10 flex flex-col gap-2 max-w-lg">
          <div
            className={`rounded-lg border px-4 py-2.5 flex items-center justify-between gap-3 ${
              isWalnut
                ? 'bg-[#14110f]/92 border-[#C5A059]/35 text-[#F4EFE6]'
                : 'bg-[#0b101b]/92 border-white/12 text-white'
            }`}
          >
            <div className="min-w-0">
              <p className="font-display text-sm font-semibold truncate">
                {activeDisplayGame.title}
              </p>
              <p
                className={`text-xs font-mono tabular-nums mt-0.5 truncate ${
                  isWalnut ? 'text-[#D8CFC2]' : 'text-slate-300'
                }`}
              >
                {[
                  focusedIndex >= 0 ? `${focusedIndex + 1}/${games.length}` : '',
                  activeDisplayGame.cusaId || 'PS4',
                  formatBytes(activeDisplayGame.fileSizeBytes),
                  activeDisplayGame.genre,
                ]
                  .filter(Boolean)
                  .join(' · ')}
              </p>
            </div>

            <div className="flex items-center gap-1.5 shrink-0">
              <button
                type="button"
                onClick={() => onToggleSelectGame(activeDisplayGame.id)}
                title="Mit Leertaste oder Shift+Klick auswählen"
                className={`px-2.5 py-1.5 rounded-md text-xs font-medium flex items-center gap-1 whitespace-nowrap transition-colors border ${
                  selectedSet.has(activeDisplayGame.id)
                    ? isWalnut
                      ? 'bg-[#B49A67] border-[#B49A67] text-[#14110F]'
                      : 'bg-[#0070D1] border-[#3395FF] text-white'
                    : isWalnut
                      ? 'bg-white/5 border-[#C5A059]/30 text-[#F4EFE6] hover:bg-white/10'
                      : 'bg-white/5 border-white/15 text-slate-200 hover:bg-white/10'
                }`}
              >
                <Check className="w-3.5 h-3.5" />
                {selectedSet.has(activeDisplayGame.id) ? 'Gewählt' : 'Auswählen'}
              </button>

              {!detailOpen && !multiSelectMode && (
                <button
                  type="button"
                  onClick={() => onOpenGameDetail(activeDisplayGame.id)}
                  className={`px-3 py-1.5 rounded-md text-xs font-medium whitespace-nowrap shrink-0 transition-colors ${
                    isWalnut
                      ? 'bg-[#B49A67] hover:bg-[#c5ac79] text-[#14110F]'
                      : 'bg-[#0070D1] hover:bg-[#1982e0] text-white'
                  }`}
                >
                  Details (Enter)
                </button>
              )}
            </div>
          </div>

          {detailOpen && (
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={onToggleInspectBack}
                className={`px-3.5 py-2 rounded-lg border text-xs font-medium flex items-center gap-2 transition-colors whitespace-nowrap ${
                  isWalnut
                    ? 'bg-[#14110f]/95 border-[#C5A059]/40 hover:border-[#C5A059] text-[#F4EFE6]'
                    : 'bg-[#111827]/95 border-white/15 hover:border-[#3395FF] text-slate-100'
                }`}
              >
                <RotateCw className={`w-3.5 h-3.5 ${isWalnut ? 'text-[#C5A059]' : 'text-[#3395FF]'}`} />
                {inspectBack ? 'Vorderseite zeigen' : 'Rückseite ansehen (180°)'}
              </button>
              <button
                type="button"
                onClick={onCloseDetail}
                className={`px-3.5 py-2 rounded-lg border text-xs font-medium transition-colors whitespace-nowrap ${
                  isWalnut
                    ? 'bg-[#F4EFE6]/95 border-[#D8CFC2] text-[#1E1916] hover:bg-white'
                    : 'bg-[#111827]/95 border-white/15 hover:border-white/30 text-slate-300 hover:text-white'
                }`}
              >
                Details schließen (Esc)
              </button>
            </div>
          )}
        </div>
      )}

      {/* Quick Left / Right Browse Arrows in 3D modes */}
      {games.length > 1 && (
        <>
          <button
            type="button"
            onClick={() => {
              if (layout === 'arc') {
                sceneApiRef.current?.spinArcBySteps(-1);
              } else {
                const cur = Math.max(0, focusedIndex);
                const prevIdx = (cur - 1 + games.length) % games.length;
                onFocusGame(games[prevIdx].id);
              }
            }}
            aria-label="Vorheriges Spiel"
            className={`fixed left-5 top-1/2 -translate-y-1/2 z-10 p-3 rounded-full border transition-colors ${
              isWalnut
                ? 'bg-[#14110f]/85 border-[#C5A059]/35 text-[#F4EFE6] hover:bg-[#14110f]'
                : 'bg-[#111827]/90 border-white/15 text-slate-200 hover:border-[#3395FF] hover:text-white'
            }`}
          >
            <ChevronLeft className="w-5 h-5" />
          </button>
          <button
            type="button"
            onClick={() => {
              if (layout === 'arc') {
                sceneApiRef.current?.spinArcBySteps(1);
              } else {
                const cur = Math.max(0, focusedIndex);
                const nextIdx = (cur + 1) % games.length;
                onFocusGame(games[nextIdx].id);
              }
            }}
            aria-label="Nächstes Spiel"
            className={`fixed top-1/2 -translate-y-1/2 z-10 p-3 rounded-full border transition-all ${
              detailOpen ? 'right-[460px]' : 'right-5'
            } ${
              isWalnut
                ? 'bg-[#14110f]/85 border-[#C5A059]/35 text-[#F4EFE6] hover:bg-[#14110f]'
                : 'bg-[#111827]/90 border-white/15 text-slate-200 hover:border-[#3395FF] hover:text-white'
            }`}
          >
            <ChevronRight className="w-5 h-5" />
          </button>
        </>
      )}

      {/* Collapsible Unified Bottom Control Dock + Bulk Action Bar */}
      <div
        className={`fixed bottom-5 left-1/2 -translate-x-1/2 z-20 flex flex-col items-center gap-2 transition-transform duration-200 max-w-[94vw] ${
          dockCollapsed ? 'translate-y-[calc(100%-14px)]' : 'translate-y-0'
        }`}
      >
        {(selectedCount > 0 || multiSelectMode) && !dockCollapsed && (
          <div
            className={`rounded-xl border px-3.5 py-2 flex flex-wrap items-center justify-center gap-2.5 shadow-2xl ${
              isWalnut
                ? 'bg-[#14110F] border-[#B49A67]/50 text-[#F4EFE6]'
                : 'bg-[#0d192e] border-[#3395FF]/45 text-white'
            }`}
          >
            <div className="flex items-center gap-2 text-xs">
              <span className="font-semibold tabular-nums whitespace-nowrap">
                {selectedCount > 0
                  ? `${selectedCount} ausgewählt`
                  : 'Mehrfachauswahl aktiv (Spiele anklicken)'}
              </span>
              {selectedCount > 0 && (
                <span className="font-mono text-xs opacity-75 tabular-nums">
                  {formatBytes(selectedTotalBytes)}
                </span>
              )}
              <button
                type="button"
                onClick={() =>
                  allVisibleSelected
                    ? onSetSelectedGames([])
                    : onSetSelectedGames(games.map((g) => g.id))
                }
                className={`text-xs hover:underline whitespace-nowrap ${
                  isWalnut ? 'text-[#E3C98D]' : 'text-[#60A5FA]'
                }`}
              >
                {allVisibleSelected ? 'Keine' : 'Alle'}
              </button>
            </div>

            {selectedCount > 0 && !confirmBulkDelete && (
              <div className="flex flex-wrap items-center gap-1.5">
                <select
                  defaultValue=""
                  aria-label="Status für Auswahl ändern"
                  onChange={(e) => {
                    const val = e.target.value as PlayStatus | '';
                    if (val) {
                      void onBulkUpdateStatus(selectedGameIds, val);
                      e.target.value = '';
                    }
                  }}
                  className={`px-2 py-1 rounded-md border text-xs focus:outline-none ${
                    isWalnut
                      ? 'bg-[#221c18] border-[#B49A67]/35 text-[#F4EFE6]'
                      : 'bg-[#090D15] border-white/15 text-slate-200'
                  }`}
                >
                  <option value="">Status…</option>
                  {PLAY_STATUSES.map((st) => (
                    <option key={st} value={st}>
                      {st}
                    </option>
                  ))}
                </select>

                <button
                  type="button"
                  onClick={() => void onBulkSetFavorite(selectedGameIds, true)}
                  className={`px-2.5 py-1 rounded-md border text-xs flex items-center gap-1 whitespace-nowrap ${
                    isWalnut
                      ? 'bg-white/5 hover:bg-white/10 border-[#B49A67]/30 text-[#F4EFE6]'
                      : 'bg-white/5 hover:bg-white/10 border-white/12 text-slate-200'
                  }`}
                >
                  <Heart className="w-3.5 h-3.5 text-rose-400" />
                  Favorit
                </button>

                <button
                  type="button"
                  disabled={isEnrichingBatch}
                  onClick={() => onBulkEnrichGames(selectedGameIds)}
                  className={`px-2.5 py-1 rounded-md border text-xs flex items-center gap-1 whitespace-nowrap disabled:opacity-50 ${
                    isWalnut
                      ? 'bg-[#B49A67]/20 hover:bg-[#B49A67]/30 border-[#B49A67]/45 text-[#F4EFE6]'
                      : 'bg-[#0070D1]/25 hover:bg-[#0070D1]/40 border-[#3395FF]/35 text-[#93c5fd]'
                  }`}
                >
                  <Sparkles className={`w-3.5 h-3.5 ${isEnrichingBatch ? 'animate-spin' : ''}`} />
                  Cover laden
                </button>

                <button
                  type="button"
                  onClick={() => setConfirmBulkDelete(true)}
                  className="px-2.5 py-1 rounded-md bg-rose-600/25 hover:bg-rose-600/40 border border-rose-500/45 text-xs font-medium text-rose-200 flex items-center gap-1 whitespace-nowrap"
                >
                  <Trash2 className="w-3.5 h-3.5" />
                  Sammlung entfernen
                </button>
              </div>
            )}

            {selectedCount > 0 && confirmBulkDelete && (
              <div className="flex items-center gap-2">
                <span className="text-xs font-medium text-rose-200 whitespace-nowrap">
                  {selectedCount === 1
                    ? '1 Spiel entfernen?'
                    : `${selectedCount} Spiele entfernen?`}
                </span>
                <button
                  type="button"
                  onClick={() => setConfirmBulkDelete(false)}
                  className="px-2.5 py-1 rounded-md bg-white/10 hover:bg-white/15 text-xs text-slate-200"
                >
                  Abbrechen
                </button>
                <button
                  type="button"
                  onClick={async () => {
                    await onBulkDeleteGames(selectedGameIds);
                    setConfirmBulkDelete(false);
                  }}
                  className="px-2.5 py-1 rounded-md bg-rose-600 hover:bg-rose-500 text-xs font-medium text-white whitespace-nowrap"
                >
                  Ja, löschen
                </button>
              </div>
            )}

            <button
              type="button"
              onClick={() => {
                setConfirmBulkDelete(false);
                onClearSelection();
              }}
              aria-label="Mehrfachauswahl beenden"
              className="p-1 rounded-md opacity-75 hover:opacity-100 hover:bg-white/10"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        <div className="flex flex-col items-center">
        <button
          type="button"
          onClick={() => setDockCollapsed((v) => !v)}
          className={`px-3.5 py-1 rounded-t-lg border border-b-0 text-xs font-medium flex items-center gap-1.5 transition-colors whitespace-nowrap ${
            isWalnut
              ? 'bg-[#F4EFE6] border-[#D8CFC2] text-[#473B33] hover:text-[#14110F]'
              : 'bg-[#111827]/95 border-white/10 text-slate-300 hover:text-white'
          }`}
        >
          {dockCollapsed ? (
            <>
              <ChevronUp className="w-3.5 h-3.5" />
              Steuerung einblenden
            </>
          ) : (
            <>
              <ChevronDown className="w-3.5 h-3.5" />
              Steuerung ausblenden
            </>
          )}
        </button>

        <div
          className={`rounded-2xl border px-3 py-2 flex flex-wrap items-center gap-2.5 shadow-2xl ${
            isWalnut
              ? 'bg-[#F4EFE6]/96 border-[#D8CFC2] text-[#1E1916]'
              : 'bg-[#111827]/95 border-white/12 text-white'
          }`}
        >

          <div
            className={`flex items-center p-0.5 rounded-lg border ${
              isWalnut
                ? 'bg-[#EAE1D3] border-[#D8CFC2]'
                : 'bg-black/35 border-white/8'
            }`}
            role="group"
            aria-label="Raum-Design"
          >
            <button
              type="button"
              onClick={() => onChangeTheme('obsidian')}
              className={`px-3 py-1.5 rounded-md text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                theme === 'obsidian'
                  ? 'bg-slate-700 text-white'
                  : isWalnut
                    ? 'text-[#473B33] hover:text-[#14110F]'
                    : 'text-slate-400 hover:text-white'
              }`}
            >
              01 Obsidian
            </button>
            <button
              type="button"
              onClick={() => onChangeTheme('walnut')}
              className={`px-3 py-1.5 rounded-md text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                theme === 'walnut'
                  ? 'bg-[#B49A67] text-[#14110F]'
                  : 'text-slate-400 hover:text-white'
              }`}
            >
              02 Walnuss
            </button>
          </div>

          <div className="relative flex items-center">
            <Search
              className={`w-3.5 h-3.5 absolute left-2.5 pointer-events-none ${
                isWalnut ? 'text-[#736557]' : 'text-slate-400'
              }`}
            />
            <input
              type="search"
              value={searchQuery}
              onChange={(e) => onSearchChange(e.target.value)}
              placeholder="Spiel oder CUSA suchen…"
              className={`pl-8 pr-3 py-1.5 w-44 sm:w-52 rounded-lg border text-xs focus:outline-none ${
                isWalnut
                  ? 'bg-white border-[#D8CFC2] text-[#1E1916] placeholder:text-[#8C7E6F] focus:border-[#B49A67]'
                  : 'bg-black/35 border-white/10 text-white placeholder:text-slate-500 focus:border-[#3395FF]'
              }`}
            />
          </div>

          {allDrives.length > 1 && (
            <select
              value={driveFilter}
              onChange={(e) => onDriveFilterChange(e.target.value)}
              aria-label="Laufwerk filtern"
              className={`px-2.5 py-1.5 rounded-lg border text-xs max-w-[170px] focus:outline-none ${
                isWalnut
                  ? 'bg-white border-[#D8CFC2] text-[#1E1916] focus:border-[#B49A67]'
                  : 'bg-black/35 border-white/10 text-slate-200 focus:border-[#3395FF]'
              }`}
            >
              <option value="ALL">Alle Laufwerke</option>
              {allDrives.map((drv) => (
                <option key={drv} value={drv}>
                  {drv}
                </option>
              ))}
            </select>
          )}

          <select
            value={sortBy}
            onChange={(e) => onSortChange(e.target.value as SortKey)}
            aria-label="Spiele sortieren"
            className={`px-2.5 py-1.5 rounded-lg border text-xs max-w-[175px] focus:outline-none ${
              isWalnut
                ? 'bg-white border-[#D8CFC2] text-[#1E1916] focus:border-[#B49A67]'
                : 'bg-black/35 border-white/10 text-slate-200 focus:border-[#3395FF]'
            }`}
          >
            {SORT_OPTIONS.map((opt) => (
              <option key={opt.value} value={opt.value}>
                {opt.label}
              </option>
            ))}
          </select>

          <button
            type="button"
            onClick={onToggleMultiSelectMode}
            className={`px-3 py-1.5 rounded-lg border text-xs font-medium flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 ${
              multiSelectMode || selectedCount > 0
                ? isWalnut
                  ? 'bg-[#14110F] border-[#14110F] text-[#F4EFE6]'
                  : 'bg-[#0070D1] border-[#3395FF] text-white'
                : isWalnut
                  ? 'bg-white border-[#D8CFC2] text-[#473B33] hover:text-[#14110F]'
                  : 'bg-black/35 border-white/10 text-slate-300 hover:text-white'
            }`}
          >
            <CheckSquare className="w-3.5 h-3.5" />
            {selectedCount > 0 ? `Auswahl (${selectedCount})` : 'Auswählen'}
          </button>

          {(missingMetadataCount > 0 || isEnrichingBatch) && (
            <button
              type="button"
              onClick={onEnrichAllMissing}
              disabled={isEnrichingBatch}
              className={`px-3 py-1.5 rounded-lg text-xs font-medium flex items-center gap-1.5 transition-colors whitespace-nowrap shrink-0 ${
                isEnrichingBatch
                  ? 'bg-slate-700 text-slate-200 cursor-wait'
                  : isWalnut
                    ? 'bg-[#B49A67] hover:bg-[#c4aa76] text-[#14110F]'
                    : 'bg-[#0070D1] hover:bg-[#1982e0] text-white'
              }`}
            >
              {isEnrichingBatch ? (
                <>
                  <Sparkles className="w-3.5 h-3.5 animate-spin" />
                  {enrichProgress
                    ? `Lade ${enrichProgress.done}/${enrichProgress.total}`
                    : 'Lade Daten…'}
                </>
              ) : (
                <>
                  <Download className="w-3.5 h-3.5" />
                  {missingMetadataCount} Cover & Texte laden
                </>
              )}
            </button>
          )}
        </div>
        </div>
      </div>
    </div>
  );
}
