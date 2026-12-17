import * as THREE from "three";
import * as CANNON from "cannon-es";
import { GUI } from "three/examples/jsm/libs/lil-gui.module.min.js";
import { EffectComposer } from "three/examples/jsm/postprocessing/EffectComposer.js";
import { RenderPass } from "three/examples/jsm/postprocessing/RenderPass.js";
import { SSAOPass } from "three/examples/jsm/postprocessing/SSAOPass.js";
import { OutputPass } from "three/examples/jsm/postprocessing/OutputPass.js";
import { createPaper, updatePaperFrame, PAPER_DESIGNS, setPaperRevealed, setTestPaperImage, preloadDefaultPaperImages } from "./paper.js";
import { loadVATData } from "./paper-vat.js";
import { createGiftIntro, getGiftBoxScale, LOCAL_PAPER_RADIUS } from "./gift-intro.js";
import { setSceneCaption } from "./scene-caption.js";

// ==================================================
// シーン基本セットアップ
// ==================================================
const app = document.getElementById("app");
const info = document.getElementById("info");

const scene = new THREE.Scene();

// 配色 — GUI から変更できる
const colorSettings = {
  background: "#980406", // 背面の壁と背景
  floor: "#980406",
};
scene.background = new THREE.Color(colorSettings.background);

// カメラ — 斜め前方から見る (GUI で調整できる)
const cameraSettings = { x: 0, y: 2.2, z: 3.6, targetY: 0.35 };
let cameraMode = "intro";
let cameraZoom = 1;
const camera = new THREE.PerspectiveCamera(
  40,
  window.innerWidth / window.innerHeight,
  0.01,
  100,
);
camera.position.set(cameraSettings.x, cameraSettings.y, cameraSettings.z);
camera.lookAt(0, cameraSettings.targetY, 0);
camera.updateMatrixWorld(true);
const giftBoxScale = getGiftBoxScale(camera.aspect);

function applyCameraSettings() {
  camera.position.set(
    cameraSettings.x * cameraZoom,
    cameraSettings.targetY + (cameraSettings.y - cameraSettings.targetY) * cameraZoom,
    cameraSettings.z * cameraZoom,
  );
  camera.lookAt(0, cameraSettings.targetY, 0);
  camera.updateMatrixWorld(true);
  updateOpenPose();
}
function framingZoom() {
  const resizeCompensation = Math.max(1, giftBoxScale / getGiftBoxScale(camera.aspect));
  if (cameraMode === "intro") return resizeCompensation;
  // Keep a generous frustum during the pour, then make a subtle dolly
  // towards the settled papers. The physical paper sizes never change.
  const narrow = camera.aspect < .9;
  const extra = narrow ? Math.max(0, Math.min(.24, (.58 - camera.aspect) * .85)) : 0;
  const pourZoom = narrow ? 1.34 + extra : 1.14;
  const choiceZoom = narrow ? 1.15 + extra * .75 : 1.08;
  const zoom = cameraMode === "reveal" ? pourZoom * (narrow ? 1.12 : 1.09)
    : cameraMode === "pour" ? pourZoom : choiceZoom;
  return zoom * resizeCompensation;
}
function setCameraMode(mode, immediate = false) {
  cameraMode = mode;
  if (immediate) {
    cameraZoom = framingZoom();
    applyCameraSettings();
  }
}
function updateCameraMotion(dt) {
  const target = framingZoom();
  if (Math.abs(target - cameraZoom) < .0001) return;
  cameraZoom += (target - cameraZoom) * (1 - Math.exp(-Math.min(dt, .05) * 5.0));
  if (Math.abs(target - cameraZoom) < .001) cameraZoom = target;
  applyCameraSettings();
}

const renderer = new THREE.WebGLRenderer({ antialias: true });
renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.75));
renderer.setSize(window.innerWidth, window.innerHeight);
renderer.outputColorSpace = THREE.SRGBColorSpace;
renderer.shadowMap.enabled = true;
renderer.shadowMap.type = THREE.PCFSoftShadowMap;
app.appendChild(renderer.domElement);

// 床と背面の壁
const FLOOR_VISUAL_Y = -0.1;
const WALL_Z = -1.1;

const floorMat = new THREE.MeshStandardMaterial({ color: colorSettings.floor });
const floor = new THREE.Mesh(new THREE.PlaneGeometry(16, 12), floorMat);
floor.rotation.x = -Math.PI / 2;
floor.position.set(0, FLOOR_VISUAL_Y, 1);
floor.receiveShadow = true;
scene.add(floor);

// Print the original monogram into the wall material, so the artwork
// receives exactly the same lighting, perspective and shadows as the wall.
// The texture covers the central four-by-three world units; clamp its
// solid-color borders across the rest of the sixteen-by-six wall.
const wallArtwork = document.createElement("canvas");
wallArtwork.width = 2048;
wallArtwork.height = 1536;
const wallArtworkCtx = wallArtwork.getContext("2d");
const wallTexture = new THREE.CanvasTexture(wallArtwork);
wallTexture.colorSpace = THREE.SRGBColorSpace;
wallTexture.repeat.set(4, 2);
wallTexture.offset.set(-1.5, 0);
wallTexture.anisotropy = Math.min(4, renderer.capabilities.getMaxAnisotropy());

// A seamless, deterministic multi-scale plaster grain. The same physical
// surface modulates both the burgundy base and the ivory ink, and also
// supplies a real bump map for the existing scene lights.
function createWallGrain() {
  const size = 512;
  const canvas = document.createElement("canvas");
  canvas.width = canvas.height = size;
  const ctx = canvas.getContext("2d");
  const image = ctx.createImageData(size, size);
  let seed = 49217;
  const random = () => {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    return seed / 4294967296;
  };
  const layers = [[3,.25], [11,.25], [31,.24], [77,.17], [191,.09]].map(([n, weight]) => ({
    n, weight, values: Float32Array.from({ length: n*n }, random)
  }));
  const smooth = t => t*t*(3-2*t);
  function sample(layer, u, v) {
    const {n,values} = layer;
    const gx = u*n, gy = v*n;
    const x = Math.floor(gx), y = Math.floor(gy);
    const fx = smooth(gx-x), fy = smooth(gy-y);
    const a = values[(y%n)*n + x%n], b = values[(y%n)*n + (x+1)%n];
    const c = values[((y+1)%n)*n + x%n], d = values[((y+1)%n)*n + (x+1)%n];
    return THREE.MathUtils.lerp(THREE.MathUtils.lerp(a,b,fx), THREE.MathUtils.lerp(c,d,fx), fy);
  }
  for (let y=0; y<size; y++) for (let x=0; x<size; x++) {
    let value = 0;
    for (const layer of layers) value += layer.weight * sample(layer, x/size, y/size);
    const shade = Math.round(128 + (value - .5) * 238);
    const i = (y*size+x)*4;
    image.data[i]=image.data[i+1]=image.data[i+2]=shade;
    image.data[i+3]=255;
  }
  ctx.putImageData(image, 0, 0);
  return canvas;
}
const wallGrain = createWallGrain();
const wallBump = new THREE.CanvasTexture(wallGrain);
wallBump.wrapS = wallBump.wrapT = THREE.RepeatWrapping;
wallBump.repeat.set(8, 3);
wallBump.anisotropy = Math.min(4, renderer.capabilities.getMaxAnisotropy());
// Match the two-world-unit plaster tiles in the central artwork texture.
const grainTile = document.createElement("canvas");
grainTile.width = grainTile.height = 1024;
grainTile.getContext("2d").drawImage(wallGrain, 0, 0, 1024, 1024);

// The floor is a separate matte woven surface: muted red textile with
// directional micro-ribs and tiny variations in the individual threads.
// Both maps repeat seamlessly across world space and retain real shadows.
function createFloorWeave() {
  const size = 512;
  const color = document.createElement("canvas"), bump = document.createElement("canvas");
  color.width = color.height = bump.width = bump.height = size;
  const cc = color.getContext("2d"), bc = bump.getContext("2d");
  const ci = cc.createImageData(size,size), bi = bc.createImageData(size,size);
  let seed = 88321;
  const rand = () => { seed = (Math.imul(seed,1664525)+1013904223)>>>0; return seed/4294967296; };
  const horizontal = Float32Array.from({length:48},rand);
  const vertical = Float32Array.from({length:48},rand);
  const tau = Math.PI*2;
  for (let y=0;y<size;y++) for(let x=0;x<size;x++) {
    const u=x/size,v=y/size;
    const a=u*48,b=v*48;
    const ix=Math.floor(a)%48,iy=Math.floor(b)%48;
    const warp=.5+.5*Math.cos(tau*a + .14*Math.sin(tau*v*6));
    const weft=.5+.5*Math.cos(tau*b + .12*Math.sin(tau*u*5));
    const over=(ix+iy)%2===0;
    const thread=over ? warp*.68+weft*.32 : weft*.68+warp*.32;
    const mottling=.42*Math.sin(tau*(u*3+v*2))+.32*Math.sin(tau*(v*7-u*4));
    const threadTone=over ? vertical[ix] : horizontal[iy];
    const fleck=rand()-.5;
    const diffuse=Math.max(191,Math.min(255,228+19*(thread-.5)+12*(threadTone-.5)+12*mottling+9*fleck));
    const relief=Math.max(0,Math.min(255,126+105*(thread-.5)+18*fleck));
    const i=(y*size+x)*4;
    ci.data[i]=ci.data[i+1]=ci.data[i+2]=diffuse;ci.data[i+3]=255;
    bi.data[i]=bi.data[i+1]=bi.data[i+2]=relief;bi.data[i+3]=255;
  }
  cc.putImageData(ci,0,0);bc.putImageData(bi,0,0);
  const map=new THREE.CanvasTexture(color), bumpMap=new THREE.CanvasTexture(bump);
  map.colorSpace=THREE.SRGBColorSpace;
  for (const tex of [map,bumpMap]) {
    tex.wrapS=tex.wrapT=THREE.RepeatWrapping;
    tex.repeat.set(12,9);
    tex.anisotropy=Math.min(4,renderer.capabilities.getMaxAnisotropy());
  }
  return {map,bumpMap};
}
const floorWeave=createFloorWeave();
floorMat.map=floorWeave.map;
floorMat.bumpMap=floorWeave.bumpMap;
floorMat.bumpScale=.014;
floorMat.roughness=.88;
floorMat.metalness=0;
floorMat.needsUpdate=true;

const wallLogo = new Image();
let wallLogoReady = false;
const wallFitCamera = new THREE.PerspectiveCamera(40, 1, .01, 100);
const header = document.querySelector(".campaign");
const logoAngle = -3.5 * Math.PI / 180;
let logoInkBounds = null;
function measureLogoInk() {
  // Measure the actual rotated white artwork, not its transparent margins
  // or invisible rectangle corners. This allows a larger stamp safely.
  const w=320, ht=Math.round(w*wallLogo.naturalHeight/wallLogo.naturalWidth);
  const canvas=document.createElement('canvas'); canvas.width=w; canvas.height=ht;
  const ctx=canvas.getContext('2d');ctx.drawImage(wallLogo,0,0,w,ht);
  const data=ctx.getImageData(0,0,w,ht).data;
  let minX=Infinity,maxX=-Infinity,minY=Infinity,maxY=-Infinity;
  const c=Math.cos(logoAngle),s=Math.sin(logoAngle);
  for(let y=0;y<ht;y++)for(let x=0;x<w;x++){
    if(data[(y*w+x)*4+3]<8)continue;
    const dx=(x+.5-w/2)/w,dy=(y+.5-ht/2)/w;
    const rx=c*dx-s*dy,ry=s*dx+c*dy;
    minX=Math.min(minX,rx);maxX=Math.max(maxX,rx);minY=Math.min(minY,ry);maxY=Math.max(maxY,ry);
  }
  const pad=.012;
  logoInkBounds={minX:minX-pad,maxX:maxX+pad,minY:minY-pad,maxY:maxY+pad};
}
function wallPointAtNdc(x, y) {
  const dir = new THREE.Vector3(x, y, .5).unproject(wallFitCamera).sub(wallFitCamera.position);
  return wallFitCamera.position.clone().addScaledVector(dir, (WALL_Z - wallFitCamera.position.z) / dir.z);
}
function fitWallStamp() {
  // Fit against the CLOSEST camera, so the actual print stays anchored to
  // its wall position throughout the entire dolly. Reserve the real title
  // height, plus a clear breathing margin, on every viewport.
  const zoom = Math.max(1, giftBoxScale / getGiftBoxScale(camera.aspect));
  wallFitCamera.fov = camera.fov;
  wallFitCamera.aspect = camera.aspect;
  wallFitCamera.position.set(cameraSettings.x * zoom,
    cameraSettings.targetY + (cameraSettings.y - cameraSettings.targetY) * zoom,
    cameraSettings.z * zoom);
  wallFitCamera.lookAt(0, cameraSettings.targetY, 0);
  wallFitCamera.updateProjectionMatrix();
  wallFitCamera.updateMatrixWorld(true);
  const vpH = Math.max(1, window.innerHeight);
  const titleBottom = header ? header.offsetTop + header.offsetHeight : 80;
  const clearGap = Math.max(13, vpH * .021);
  const topFraction = Math.min(.42, Math.max(.115, (titleBottom + clearGap) / vpH));
  const ndcTop = 1 - 2 * topFraction;
  const allowedTop = wallPointAtNdc(0, ndcTop).y;
  const allowedBottom = FLOOR_VISUAL_Y + .15;
  const areaHeight = Math.max(0, allowedTop - allowedBottom);
  const areaWidth = Math.max(0, wallPointAtNdc(.88, ndcTop).x - wallPointAtNdc(-.88, ndcTop).x);
  const b=logoInkBounds;
  if(!b || !Number.isFinite(b.minX)) return {width:0,x:0,y:0};
  const width = Math.min(camera.aspect < .9 ? 1.76 : 2.02,
    areaHeight / (b.maxY-b.minY), areaWidth / (b.maxX-b.minX));
  return { width, x: -width*(b.minX+b.maxX)/2,
    y: (allowedTop + allowedBottom)/2 + width*(b.minY+b.maxY)/2 };
}
function paintWallBranding() {
  const ctx = wallArtworkCtx;
  const pixelsPerUnit = wallArtwork.width / 4;
  ctx.globalAlpha = 1;
  ctx.globalCompositeOperation = "source-over";
  ctx.fillStyle = colorSettings.background;
  ctx.fillRect(0, 0, wallArtwork.width, wallArtwork.height);
  if (wallLogoReady) {
    const fit = fitWallStamp();
    const width = fit.width * pixelsPerUnit;
    const height = width * wallLogo.naturalHeight / wallLogo.naturalWidth;
    const centerY = (FLOOR_VISUAL_Y + 3 - fit.y) * pixelsPerUnit;
    if (width > 0) {
      ctx.save();
      ctx.translate(wallArtwork.width / 2 + fit.x*pixelsPerUnit, centerY);
      ctx.rotate(logoAngle);
      ctx.globalAlpha = .82;
      ctx.imageSmoothingQuality = "high";
      ctx.drawImage(wallLogo, -width / 2, -height / 2, width, height);
      ctx.restore();
    }
  }
  ctx.save();
  ctx.globalCompositeOperation = "soft-light";
  ctx.globalAlpha = .68;
  ctx.fillStyle = ctx.createPattern(grainTile, "repeat");
  ctx.fillRect(0, 0, wallArtwork.width, wallArtwork.height);
  ctx.restore();
  wallTexture.needsUpdate = true;
}
paintWallBranding();
wallLogo.onload = () => { measureLogoInk(); wallLogoReady = true; paintWallBranding(); };
wallLogo.src = new URL("../assets/logo-lordre-white.webp", import.meta.url).href;
document.fonts?.ready.then(() => { if (wallLogoReady) paintWallBranding(); });

const wallMat = new THREE.MeshStandardMaterial({
  color: 0xffffff,
  map: wallTexture,
  bumpMap: wallBump,
  bumpScale: .026,
  roughness: .96,
  metalness: 0,
});
const wall = new THREE.Mesh(new THREE.PlaneGeometry(16, 6), wallMat);
wall.position.set(0, FLOOR_VISUAL_Y + 3, WALL_Z);
wall.receiveShadow = true;
scene.add(wall);

// ライト
const ambient = new THREE.AmbientLight(0xffffff, 1.25);
scene.add(ambient);

const dirLight = new THREE.DirectionalLight(0xffffff, 1.15);
dirLight.position.set(-2, 2.6, 1.4);
dirLight.castShadow = true;
dirLight.shadow.mapSize.set(2048, 2048);
dirLight.shadow.camera.left = -4;
dirLight.shadow.camera.right = 4;
dirLight.shadow.camera.top = 4;
dirLight.shadow.camera.bottom = -3;
dirLight.shadow.camera.near = 0.1;
dirLight.shadow.camera.far = 12;
dirLight.shadow.bias = -0.001;
scene.add(dirLight);

const fillLight = new THREE.DirectionalLight(0xffffff, 0);
fillLight.position.set(-2, 1, -1);
scene.add(fillLight);

// ポストプロセス — SSAO で折り目・凹みを暗くする
const composer = new EffectComposer(renderer);
composer.addPass(new RenderPass(scene, camera));

const ssaoPass = new SSAOPass(
  scene,
  camera,
  window.innerWidth,
  window.innerHeight,
);
ssaoPass.kernelRadius = 0.01;
ssaoPass.minDistance = 0.0001;
ssaoPass.maxDistance = 0.08;
// 注意: SSAOPass に intensity プロパティは無い (設定しても no-op)。
// オン/オフは ssaoPass.enabled、強さの調整は kernelRadius / maxDistance で行う。
composer.addPass(ssaoPass);

composer.addPass(new OutputPass());

// ==================================================
// GUI
// ==================================================
const MAX_PAPERS = 50;
const urlParams = new URLSearchParams(window.location.search);
// openFrame: 開いた状態で表示するフレーム。0 = 完全に開き切り、
// 少し上げるとクシャ感が残る (VAT フレームは 0 に近いほど平ら)
const animSettings = { speed: 1.5, openFrame: 4 };
// 紙の枚数 — GUI スライダーか URL パラメータ (?papers=10) で変更できる
const paperSettings = {
  count: Math.min(
    MAX_PAPERS,
    Math.max(1, parseInt(urlParams.get("papers"), 10) || 7),
  ),
};
// GUI は ?gui=on を付けた時だけ表示する
const showGui = urlParams.get("gui") === "on";

// 記事用デバッグフラグ:
//   ?frame=N        全紙を指定フレームで静止表示 (スクショ用。?papers=1 と併用推奨)
//   ?ssao=数値      SSAO 強度を上書き (例 ?ssao=0 でオフ)
//   ?debug=physics  衝突球をワイヤーフレーム表示
const debugFrameParam = urlParams.get("frame");
const debugFrame = debugFrameParam !== null ? parseFloat(debugFrameParam) : null;
const debugPhysics = urlParams.get("debug") === "physics";
const ssaoOverride = urlParams.get("ssao");
if (ssaoOverride !== null && parseFloat(ssaoOverride) <= 0) {
  ssaoPass.enabled = false;
}
const gui = new GUI();
if (!showGui) gui.hide();

const lightFolder = gui.addFolder("Lighting");
lightFolder.add(ambient, "intensity", 0, 3, 0.01).name("Ambient");
lightFolder.add(dirLight, "intensity", 0, 4, 0.01).name("Key Light");
lightFolder.add(dirLight.position, "x", -5, 5, 0.1).name("Key X");
lightFolder.add(dirLight.position, "y", 0, 5, 0.1).name("Key Y");
lightFolder.add(dirLight.position, "z", -5, 5, 0.1).name("Key Z");
lightFolder.add(fillLight, "intensity", 0, 2, 0.01).name("Fill Light");

const ssaoFolder = gui.addFolder("SSAO");
ssaoFolder.add(ssaoPass, "kernelRadius", 0.001, 0.5, 0.001).name("Radius");
ssaoFolder.add(ssaoPass, "minDistance", 0.0001, 0.01, 0.0001).name("Min Dist");
ssaoFolder.add(ssaoPass, "maxDistance", 0.01, 0.5, 0.001).name("Max Dist");
ssaoFolder.add(ssaoPass, "enabled").name("Enabled");

const shadowFolder = gui.addFolder("Shadow");
shadowFolder.add(dirLight.shadow, "bias", -0.01, 0.01, 0.0001).name("Bias");

const colorFolder = gui.addFolder("Colors");
colorFolder
  .addColor(colorSettings, "background")
  .name("Background")
  .onChange((v) => {
    scene.background.set(v);
    paintWallBranding();
  });
colorFolder
  .addColor(colorSettings, "floor")
  .name("Floor")
  .onChange((v) => {
    floorMat.color.set(v);
  });

gui.add(animSettings, "speed", 0.1, 5, 0.1).name("Speed");
gui
  .add(animSettings, "openFrame", 0, 12, 0.5)
  .name("Open Frame")
  .onChange(() => {
    // 開いている紙があれば即時反映
    if (activePaper && activePaper.state === "open") {
      activePaper.frameIdx = animSettings.openFrame;
      updatePaperFrame(activePaper, animData, activePaper.frameIdx);
    } else if (activePaper && activePaper.target) {
      activePaper.target.frameIdx = animSettings.openFrame;
    }
  });
gui
  .add(paperSettings, "count", 1, MAX_PAPERS, 1)
  .name("Papers")
  .onFinishChange(syncPaperCount);

const cameraFolder = gui.addFolder("Camera");
cameraFolder
  .add(cameraSettings, "x", -4, 4, 0.05)
  .name("X")
  .onChange(applyCameraSettings);
cameraFolder
  .add(cameraSettings, "y", 0.2, 4, 0.05)
  .name("Y")
  .onChange(applyCameraSettings);
cameraFolder
  .add(cameraSettings, "z", 0.8, 7, 0.05)
  .name("Z")
  .onChange(applyCameraSettings);
cameraFolder
  .add(cameraSettings, "targetY", 0, 2, 0.05)
  .name("Target Y")
  .onChange(applyCameraSettings);
cameraFolder
  .add(camera, "fov", 10, 90, 1)
  .name("FOV")
  .onChange(() => {
    camera.updateProjectionMatrix();
    updateOpenPose();
  });

// ==================================================
// GUI: 撮影用フラグ (記事のスクショ向け)
// decode / normals はロード時に一度だけ効くので、URL を組み立ててリロードする。
// Pose Frame だけは ?frame= で起動中ならライブで反映される。
// ==================================================
const captureSettings = {
  decode: urlParams.get("decode") || "correct",
  normals: urlParams.get("normals") || "smooth",
  poseFrame: debugFrame !== null ? debugFrame : -1,
  physics: debugPhysics,
  apply() {
    const p = new URLSearchParams(window.location.search);
    p.set("gui", "on");
    p.set("papers", String(paperSettings.count));

    const setOrDelete = (key, value, defaultValue) => {
      if (value === defaultValue) p.delete(key);
      else p.set(key, value);
    };
    setOrDelete("decode", captureSettings.decode, "correct");
    setOrDelete("normals", captureSettings.normals, "smooth");
    setOrDelete("frame", String(captureSettings.poseFrame), "-1");
    if (ssaoPass.enabled) p.delete("ssao");
    else p.set("ssao", "0");
    if (captureSettings.physics) p.set("debug", "physics");
    else p.delete("debug");

    window.location.search = p.toString();
  },
};

const captureFolder = gui.addFolder("Capture (Apply でリロード)");
captureFolder
  .add(captureSettings, "decode", ["correct", "naive", "reversed", "noflip", "nomirror"])
  .name("Decode");
captureFolder
  .add(captureSettings, "normals", ["smooth", "flat"])
  .name("Normals");
captureFolder
  .add(captureSettings, "poseFrame", -1, 49, 0.5)
  .name("Pose Frame (-1=off)")
  .onChange((value) => {
    // すでに ?frame= で起動していれば、その場でフレームを差し替える
    if (debugFrame === null || value < 0 || !animData) return;
    for (const paper of papers) {
      if (paper.state !== "posed") continue;
      paper.frameIdx = Math.max(0, Math.min(value, animData.frameCount - 1));
      updatePaperFrame(paper, animData, paper.frameIdx);
    }
  });
captureFolder.add(captureSettings, "physics").name("Show Colliders");
captureFolder.add(captureSettings, "apply").name("▶ Apply & Reload");

// ==================================================
// データロード → 紙メッシュ作成（3枚）
// ==================================================
const papers = [];
let animData = null;
let activePaper = null;
let introDrop = null;
let giftIntro = null;
let choiceNotice = "pending";
const gestureStatus = document.getElementById("gesture-status");
const reduceMotion = window.matchMedia("(prefers-reduced-motion: reduce)");
const INTRO_DELAY = 0.30;
const INTRO_STAGGER = 0.20;

const PAPER_OFFSETS = [
  [-1.2, 0.02, -0.25],
  [0, 0.02, -0.35],
  [1.2, 0.02, -0.25],
  [-0.85, 0.02, 0.35],
  [0.85, 0.02, 0.35],
  [-0.42, 0.02, 0.9],
  [0.42, 0.02, 0.9],
];

// 開いた紙: カメラ正面 OPEN_DISTANCE 先に、画面高さの90%で正対表示する
// (ステージ上のどの紙玉よりもカメラに近い距離にして、必ず最前面に見えるようにする)
const OPEN_SCREEN_RATIO = 0.78;
const OPEN_DISTANCE = 1.5;
const MAX_CLOSED_SCALE = .82;
let closedScale = MAX_CLOSED_SCALE;
let meshRadius = .25;
let visualRadius = .25;
let visibleVertexIndices = [];

const flatSize = { width: 1, depth: 1.4 };

// 紙玉が動ける床の範囲 (壁と画面から決めた固定ステージ)
const STAGE_BOUNDS = { minX: -2.4, maxX: 2.4, minZ: WALL_Z, maxZ: 1.7 };
const OPEN_DURATION = 1.15;
const DISCARD_DURATION = 1.25;
const ROLL_LINEAR_RESISTANCE = 2.6;
const ROLL_ANGULAR_RESISTANCE = 4.5;
const ROLL_SETTLE_SPEED = 0.018;
const PHYSICS_STEP = 1 / 60;
const PAPER_MASS = 0.16;

// 掴んで投げる操作
const GRAB_LIFT = 0.5;
const GRAB_STIFFNESS = 14;
const GRAB_MAX_SPEED = 4.5;
const THROW_MAX_SPEED = 3.2;
const CLICK_DRAG_THRESHOLD_PX = 6;

// くしゃくしゃ状態の衝突球・回転中心 — VAT ロード後に実測値で上書きする
let collisionRadius = 0.25;
let restCenterY = FLOOR_VISUAL_Y + 0.25; // 静止時の紙玉中心の高さ
let restMeshY = 0.02; // 静止時のメッシュ原点の高さ
const crumpleCenter = new THREE.Vector3(0, 0.2, 0);

// ==================================================
// 簡易物理 — 丸まった紙だけ球体剛体として扱う
// ==================================================
const physicsWorld = new CANNON.World({
  gravity: new CANNON.Vec3(0, -7.0, 0),
});
physicsWorld.allowSleep = false;
physicsWorld.defaultContactMaterial.friction = 0.8;
physicsWorld.defaultContactMaterial.restitution = 0.15;

const paperMaterial = new CANNON.Material("paper");
const floorPhysicsMaterial = new CANNON.Material("floor");
physicsWorld.addContactMaterial(
  new CANNON.ContactMaterial(paperMaterial, floorPhysicsMaterial, {
    friction: 1.0,
    restitution: 0.12,
  }),
);
// 紙同士 — 軽く弾む
physicsWorld.addContactMaterial(
  new CANNON.ContactMaterial(paperMaterial, paperMaterial, {
    friction: 0.6,
    restitution: 0.3,
  }),
);

const floorBody = new CANNON.Body({
  mass: 0,
  material: floorPhysicsMaterial,
  shape: new CANNON.Plane(),
  position: new CANNON.Vec3(0, FLOOR_VISUAL_Y, 0),
  quaternion: new CANNON.Quaternion().setFromEuler(-Math.PI / 2, 0, 0),
});
physicsWorld.addBody(floorBody);

// メッシュ原点は紙玉の底付近にあるため、剛体の中心(=紙玉の中心)との間で
// crumpleCenter ぶんのオフセットを行き来させる。
const _crumpleOffset = new THREE.Vector3();
function crumpleWorldOffset(scale, quaternion) {
  return _crumpleOffset
    .copy(crumpleCenter)
    .multiplyScalar(scale)
    .applyQuaternion(quaternion);
}

function createPaperBody(paper) {
  const off = crumpleWorldOffset(closedScale, paper.mesh.quaternion);
  const body = new CANNON.Body({
    mass: PAPER_MASS,
    material: paperMaterial,
    shape: new CANNON.Sphere(collisionRadius),
    linearDamping: 0.15,
    angularDamping: 0.35,
    position: new CANNON.Vec3(
      paper.mesh.position.x + off.x,
      paper.mesh.position.y + off.y,
      paper.mesh.position.z + off.z,
    ),
  });
  body.quaternion.set(
    paper.mesh.quaternion.x,
    paper.mesh.quaternion.y,
    paper.mesh.quaternion.z,
    paper.mesh.quaternion.w,
  );
  physicsWorld.addBody(body);
  return body;
}

function setPaperBodyDynamic(paper, enabled) {
  const body = paper.body;
  body.type = enabled ? CANNON.Body.DYNAMIC : CANNON.Body.KINEMATIC;
  body.mass = enabled ? PAPER_MASS : 0;
  body.collisionFilterGroup = enabled ? 1 : 0;
  body.collisionFilterMask = enabled ? 1 : 0;
  if (!enabled) {
    body.velocity.set(0, 0, 0);
    body.angularVelocity.set(0, 0, 0);
    body.force.set(0, 0, 0);
    body.torque.set(0, 0, 0);
  }
  body.updateMassProperties();
  body.wakeUp();
}

function syncBodyToMesh(paper) {
  const off = crumpleWorldOffset(paper.mesh.scale.x, paper.mesh.quaternion);
  paper.body.position.set(
    paper.mesh.position.x + off.x,
    paper.mesh.position.y + off.y,
    paper.mesh.position.z + off.z,
  );
  paper.body.quaternion.set(
    paper.mesh.quaternion.x,
    paper.mesh.quaternion.y,
    paper.mesh.quaternion.z,
    paper.mesh.quaternion.w,
  );
}

function syncMeshToBody(paper, scale = closedScale) {
  paper.mesh.quaternion.set(
    paper.body.quaternion.x,
    paper.body.quaternion.y,
    paper.body.quaternion.z,
    paper.body.quaternion.w,
  );
  const off = crumpleWorldOffset(scale, paper.mesh.quaternion);
  paper.mesh.position.set(
    paper.body.position.x - off.x,
    paper.body.position.y - off.y,
    paper.body.position.z - off.z,
  );
  paper.mesh.scale.setScalar(scale);
}

function isOnGround(body) {
  return body.position.y <= restCenterY + 0.05;
}

function applyRollingResistance(body, dt) {
  const linearDecay = Math.exp(-ROLL_LINEAR_RESISTANCE * dt);
  const angularDecay = Math.exp(-ROLL_ANGULAR_RESISTANCE * dt);
  body.velocity.x *= linearDecay;
  body.velocity.z *= linearDecay;
  body.angularVelocity.x *= angularDecay;
  body.angularVelocity.y *= angularDecay;
  body.angularVelocity.z *= angularDecay;
}

function finishRollingPaper(paper, maxFrame) {
  paper.state = "closed";
  paper.time = 0;
  paper.homePosition.copy(paper.mesh.position);
  paper.homeRotation.copy(paper.mesh.rotation);
  paper.frameIdx = maxFrame;
  updatePaperFrame(paper, animData, paper.frameIdx);
  syncBodyToMesh(paper);
  syncMeshToBody(paper);
}

function applyPhysicsBounds(dt) {
  camera.updateMatrixWorld(true);
  for (const paper of papers) {
    if (!paper.body || paper.state === "discarding" ||
        (paper.body.type !== CANNON.Body.DYNAMIC && paper.state !== "grabbed")) continue;
    const body = paper.body;
    const bounds = getThrowBounds(body.position.y, body.position.z);
    // Invisible frustum-aware walls. Reflect the outgoing velocity and keep
    // the entire crumpled ball in frame rather than letting it drift offscreen.
    if (body.position.x < bounds.minX) {
      body.position.x = bounds.minX;
      if (body.velocity.x < 0) body.velocity.x *= -.28;
    } else if (body.position.x > bounds.maxX) {
      body.position.x = bounds.maxX;
      if (body.velocity.x > 0) body.velocity.x *= -.28;
    }
    if (body.position.z < bounds.minZ) {
      body.position.z = bounds.minZ;
      if (body.velocity.z < 0) body.velocity.z *= -.27;
    } else if (body.position.z > bounds.maxZ) {
      body.position.z = bounds.maxZ;
      if (body.velocity.z > 0) body.velocity.z *= -.27;
    }
    // A front/depth correction can change the visible width at this Z.
    const revised = getThrowBounds(body.position.y, body.position.z);
    if (body.position.x < revised.minX || body.position.x > revised.maxX) {
      body.position.x = Math.max(revised.minX, Math.min(revised.maxX, body.position.x));
      if (Math.sign(body.velocity.x) === Math.sign(body.position.x)) body.velocity.x *= -.28;
    }
    body.aabbNeedsUpdate = true;
  }
}

function clamp01(value) {
  return Math.min(Math.max(value, 0), 1);
}

function easeOutCubic(t) {
  return 1 - Math.pow(1 - t, 3);
}

function easeInCubic(t) {
  return t * t * t;
}

function easeInOutCubic(t) {
  return t < 0.5 ? 4 * t * t * t : 1 - Math.pow(-2 * t + 2, 3) / 2;
}

function lerp(a, b, t) {
  return a + (b - a) * t;
}

function randomRange(min, max) {
  return min + Math.random() * (max - min);
}

function captureTransform(paper) {
  return {
    position: paper.mesh.position.clone(),
    quaternion: paper.mesh.quaternion.clone(),
    scale: paper.mesh.scale.x,
    frameIdx: paper.frameIdx,
  };
}

// Exact perspective side planes, inset from the screen edge. A sphere
// cannot cross either plane, even if its closest folds protrude in depth.
function getThrowBounds(y = restCenterY, z = 0) {
  const marginRadius = visualRadius;
  const minZ = STAGE_BOUNDS.minZ + collisionRadius;
  const maxZ = Math.min(STAGE_BOUNDS.maxZ - collisionRadius, camera.aspect < .9 ? 1.42 : 1.7);
  const k = Math.tan(THREE.MathUtils.degToRad(camera.fov * .5)) * camera.aspect * .92;
  const e = camera.matrixWorldInverse.elements;
  const viewX = e[4] * y + e[8] * z + e[12];
  const depth = -(e[6] * y + e[10] * z + e[14]);
  const depthSlope = -e[2];
  const pad = marginRadius * Math.hypot(1, k);
  let minX = STAGE_BOUNDS.minX + marginRadius, maxX = STAGE_BOUNDS.maxX - marginRadius;
  for (const side of [-1, 1]) {
    const a = side * e[0] - k * depthSlope;
    const b = k * depth - side * viewX - pad;
    if (a > 1e-6) maxX = Math.min(maxX, b / a);
    else if (a < -1e-6) minX = Math.max(minX, b / a);
  }
  if (minX > maxX) minX = maxX = (minX + maxX) / 2;
  return { minX, maxX, minZ, maxZ };
}

// Render-side safety net for all visible meshes, including the paper in
// hand, animations and the instant it leaves the moving gift. Crumpled
// meshes use their measured enclosing sphere; deforming sheets use every
// indexed vertex. Move the mesh inward (or away from camera if necessary)
// instead of changing its scale or cropping its silhouette.
const _safeViewMatrix = new THREE.Matrix4();
const _safeCenter = new THREE.Vector3();
const _safeRight = new THREE.Vector3();
const _safeForward = new THREE.Vector3();
function keepRenderedPapersInFrame() {
  const k = Math.tan(THREE.MathUtils.degToRad(camera.fov * .5)) * camera.aspect * .95;
  _safeRight.setFromMatrixColumn(camera.matrixWorld, 0);
  camera.getWorldDirection(_safeForward);
  for (const p of papers) {
    const mesh = p.mesh;
    if (!mesh.visible) continue;
    mesh.updateMatrixWorld(true);
    _safeViewMatrix.multiplyMatrices(camera.matrixWorldInverse, mesh.matrixWorld);
    let lo = -Infinity, hi = Infinity;
    if (Math.abs(p.frameIdx - (animData.frameCount - 1)) < 1e-5) {
      _safeCenter.copy(crumpleCenter).applyMatrix4(_safeViewMatrix);
      const depth = -_safeCenter.z;
      const pad = meshRadius * mesh.scale.x * Math.hypot(1, k);
      lo = -k * depth + pad - _safeCenter.x;
      hi = k * depth - pad - _safeCenter.x;
    } else {
      const e = _safeViewMatrix.elements, a = p.positionAttr.array;
      for (const i of visibleVertexIndices) {
        const x = a[i * 3], y = a[i * 3 + 1], z = a[i * 3 + 2];
        const vx = e[0]*x + e[4]*y + e[8]*z + e[12];
        const depth = -(e[2]*x + e[6]*y + e[10]*z + e[14]);
        lo = Math.max(lo, -k * depth - vx);
        hi = Math.min(hi, k * depth - vx);
      }
    }
    if (!Number.isFinite(lo) || !Number.isFinite(hi)) continue;
    if (lo > hi) {
      const back = (lo - hi) / (2 * k) + .005;
      mesh.position.addScaledVector(_safeForward, back);
      lo -= k * back;
      hi += k * back;
    }
    const shift = Math.max(lo, Math.min(hi, 0));
    if (Math.abs(shift) > 1e-6) mesh.position.addScaledVector(_safeRight, shift);
    mesh.updateMatrixWorld(true);
  }
}

// The campaign remains HTML (so its typographic rendering and scrim
// contrast are unchanged). Clip its surface by the projected foreground
// paper silhouette, which makes the 3D sheet cover the text instead of
// requiring the entire title to fade in and out.
const _occlusionMatrix = new THREE.Matrix4();
const _occlusionCenter = new THREE.Vector3();
const canClipPath = CSS.supports("clip-path", 'path(evenodd, "M 0 0 L 2 0 L 2 2 Z")');
let lastCampaignClip = "";
function setCampaignClip(value) {
  if (!header || lastCampaignClip === value) return;
  header.style.clipPath = value;
  header.style.webkitClipPath = value;
  lastCampaignClip = value;
}
function silhouetteHull(points) {
  if(points.length<3)return points;
  points.sort((a,b)=>a.x-b.x||a.y-b.y);
  const cross=(a,b,c)=>(b.x-a.x)*(c.y-a.y)-(b.y-a.y)*(c.x-a.x);
  const lower=[],upper=[];
  for(const p of points){while(lower.length>=2&&cross(lower[lower.length-2],lower[lower.length-1],p)<=0)lower.pop();lower.push(p);}
  for(let i=points.length-1;i>=0;i--){const p=points[i];while(upper.length>=2&&cross(upper[upper.length-2],upper[upper.length-1],p)<=0)upper.pop();upper.push(p);}
  lower.pop();upper.pop();return lower.concat(upper);
}
function updateCampaignOcclusion() {
  if(!header || !giftIntro) {setCampaignClip("");return;}
  const rect=header.getBoundingClientRect();
  if(rect.width<=0||rect.height<=0){setCampaignClip("");return;}
  const w=window.innerWidth,h=window.innerHeight;
  const ky=Math.tan(THREE.MathUtils.degToRad(camera.fov/2)),kx=ky*camera.aspect;
  const allPoints=[];
  for(const p of papers) {
    if(!p.mesh.visible)continue;
    const mesh=p.mesh, sphere=mesh.geometry.boundingSphere;
    _occlusionMatrix.multiplyMatrices(camera.matrixWorldInverse,mesh.matrixWorld);
    // Cheap rejection for the balls sitting deep in the box or on the floor.
    if(sphere) {
      _occlusionCenter.copy(sphere.center).applyMatrix4(_occlusionMatrix);
      const radius=sphere.radius*Math.max(mesh.scale.x,mesh.scale.y,mesh.scale.z);
      const depth=-_occlusionCenter.z;
      if(depth>radius+.01){
        const ys=[(_occlusionCenter.y-radius)/(depth-radius),(_occlusionCenter.y-radius)/(depth+radius),
          (_occlusionCenter.y+radius)/(depth-radius),(_occlusionCenter.y+radius)/(depth+radius)];
        const top=(1-Math.max(...ys)/ky)*h/2,bottom=(1-Math.min(...ys)/ky)*h/2;
        if(top>rect.bottom+2||bottom<rect.top-2)continue;
      }
    }
    const e=_occlusionMatrix.elements,a=p.positionAttr.array;
    let minX=Infinity,maxX=-Infinity,minY=Infinity,maxY=-Infinity;
    const points=[],seen=new Set();
    for(const i of visibleVertexIndices){
      const x=a[i*3],y=a[i*3+1],z=a[i*3+2];
      const vx=e[0]*x+e[4]*y+e[8]*z+e[12],vy=e[1]*x+e[5]*y+e[9]*z+e[13];
      const depth=-(e[2]*x+e[6]*y+e[10]*z+e[14]);
      if(depth<=.01)continue;
      const px=Math.round(((1+vx/(depth*kx))*w/2-rect.left)*2)/2;
      const py=Math.round(((1-vy/(depth*ky))*h/2-rect.top)*2)/2;
      minX=Math.min(minX,px);maxX=Math.max(maxX,px);minY=Math.min(minY,py);maxY=Math.max(maxY,py);
      const key=px+","+py;
      if(!seen.has(key)){seen.add(key);points.push({x:px,y:py});}
    }
    if(maxX<0||minX>rect.width||maxY<0||minY>rect.height||points.length<3)continue;
    allPoints.push(...silhouetteHull(points));
  }
  if(allPoints.length<3){setCampaignClip("");return;}
  const hull=silhouetteHull(allPoints);
  const cx=hull.reduce((s,p)=>s+p.x,0)/hull.length,cy=hull.reduce((s,p)=>s+p.y,0)/hull.length;
  // Expand by a fraction of a pixel so white type never leaks across an
  // antialiased paper edge. Multiple intersecting silhouettes stay hidden.
  for(const p of hull){
    const len=Math.max(.01,Math.hypot(p.x-cx,p.y-cy));
    p.x+=(p.x-cx)/len*1.2;p.y+=(p.y-cy)/len*1.2;
  }
  const n=x=>Math.round(x*2)/2;
  const rw=n(rect.width),rh=n(rect.height);
  if(canClipPath){
    const hole=hull.map((p,i)=>(i?"L ":"M ")+n(p.x)+" "+n(p.y)).join(" ");
    setCampaignClip('path(evenodd, "M 0 0 H '+rw+' V '+rh+' H 0 Z '+hole+' Z")');
  }else{
    const outer=["0px 0px",rw+"px 0px",rw+"px "+rh+"px","0px "+rh+"px","0px 0px"];
    const hole=hull.map(p=>n(p.x)+"px "+n(p.y)+"px");
    setCampaignClip("polygon(evenodd, "+outer.concat(hole,[hole[0],outer[0]]).join(", ")+")");
  }
}

const _viewDir = new THREE.Vector3();
function computeOpenPose() {
  camera.getWorldDirection(_viewDir);
  const position = camera.position
    .clone()
    .addScaledVector(_viewDir, OPEN_DISTANCE);

  // 紙の法線(+Y)をカメラへ向け、紙の上端(+Z)を画面の上方向に揃える
  const yAxis = _viewDir.clone().negate();
  const zAxis = new THREE.Vector3(0, 1, 0).applyQuaternion(camera.quaternion);
  const xAxis = new THREE.Vector3().crossVectors(yAxis, zAxis);
  const quaternion = new THREE.Quaternion().setFromRotationMatrix(
    new THREE.Matrix4().makeBasis(xAxis, yAxis, zAxis),
  );

  // 画面高さの 90% に合わせる (幅がはみ出す場合は幅で制限)
  const viewH =
    2 * Math.tan(THREE.MathUtils.degToRad(camera.fov * 0.5)) * OPEN_DISTANCE;
  const viewW = viewH * camera.aspect;
  // Keep a small red margin around the art, with room for the result below.
  const widthRatio = camera.aspect < .9 ? OPEN_SCREEN_RATIO : .84;
  const scale = Math.min((viewH * .74) / flatSize.depth, (viewW * widthRatio) / flatSize.width);
  position.addScaledVector(zAxis, viewH * .042);

  return { position, quaternion, scale };
}

// カメラや画面が変わった時、開いている紙を追従させる
function updateOpenPose() {
  if (!activePaper) return;
  if (activePaper.state === "opening" && activePaper.target) {
    const pose = computeOpenPose();
    activePaper.target.position.copy(pose.position);
    activePaper.target.quaternion.copy(pose.quaternion);
    activePaper.target.scale = pose.scale;
  } else if (activePaper.state === "open") {
    const pose = computeOpenPose();
    activePaper.mesh.position.copy(pose.position);
    activePaper.mesh.quaternion.copy(pose.quaternion);
    activePaper.mesh.scale.setScalar(pose.scale);
  }
}

async function init() {
  const imagesReady = preloadDefaultPaperImages();
  info.textContent = "Preparando os papéis…";

  // VAT ファイル (FBX + EXR) からアニメーションデータを構築。
  // パスはこのファイル (src/) の1つ上の階層基準 — vite の開発サーバーでも、
  // docs/ をそのまま静的配信した場合でも同じ場所に解決される。
  // (new URL(リテラル, import.meta.url) は vite に書き換えられるため文字列で組む)
  const moduleDir = import.meta.url.replace(/[^/]*$/, "");
  const [vat] = await Promise.all([loadVATData(moduleDir + "../vat/"), imagesReady]);
  animData = vat;

  // 開いた紙の実寸 — 画面比率に合わせたスケール計算に使う
  flatSize.width = animData.flat.width;
  flatSize.depth = animData.flat.depth;

  // くしゃくしゃメッシュの実測値で衝突球と回転中心を設定
  // 紙玉の底が見た目の床 (FLOOR_VISUAL_Y) に接するようにする
  crumpleCenter.fromArray(animData.crumple.center);
  // Measure every rendered vertex at the final crumpled frame, not only
  // the 90th-percentile physics sphere. This includes protruding folds.
  visibleVertexIndices = [...new Set(animData.indices)];
  const last = (animData.frameCount - 1) * animData.vertexCount * 3;
  meshRadius = animData.crumple.radius;
  for (const i of visibleVertexIndices) {
    const off = last + i * 3;
    meshRadius = Math.max(meshRadius, Math.hypot(
      animData.positions[off] - crumpleCenter.x,
      animData.positions[off + 1] - crumpleCenter.y,
      animData.positions[off + 2] - crumpleCenter.z,
    ));
  }
  // One world-space size throughout the interaction, selected to fit the
  // seven balls inside the actual gift, rather than growing at its mouth.
  closedScale = Math.min(MAX_CLOSED_SCALE, LOCAL_PAPER_RADIUS * giftBoxScale / meshRadius);
  visualRadius = meshRadius * closedScale;
  collisionRadius = animData.crumple.radius * closedScale;
  // 半径は90パーセンタイル値なので、はみ出た角がめり込まないよう少し余裕を持たせる
  restCenterY = FLOOR_VISUAL_Y + collisionRadius * 1.08;
  restMeshY = restCenterY - crumpleCenter.y * closedScale;
  floorBody.position.y = restCenterY - collisionRadius;
  console.log(
    "[VAT] physics: collisionRadius =", collisionRadius.toFixed(3),
    "restCenterY =", restCenterY.toFixed(3),
  );

  if (debugFrame !== null) {
    // 記事用: 指定フレームで静止させてスクショを撮るモード (?frame=N)
    for (let i = 0; i < paperSettings.count; i++) {
      const position =
        paperSettings.count === 1
          ? new THREE.Vector3(0, restMeshY, 0.2) // 1枚なら中央に置く
          : initialPaperPosition(i);
      const paper = spawnPaper(position, false);
      setPaperBodyDynamic(paper, false);
      paper.state = "posed"; // どの状態分岐にも入らない = 物理もアニメも動かない
      paper.frameIdx = Math.max(0, Math.min(debugFrame, animData.frameCount - 1));
      updatePaperFrame(paper, animData, paper.frameIdx);
    }
  } else if (reduceMotion.matches || urlParams.get("intro") === "skip") {
    setCameraMode("floor", true);
    for (let i = 0; i < paperSettings.count; i++) {
      spawnPaper(initialPaperPosition(i), false);
    }
  } else if (paperSettings.count <= PAPER_DESIGNS.length && urlParams.get("intro") !== "drop") {
    startGiftIntro();
  } else {
    // Schedule against rendered frames rather than wall-clock timers:
    // the entrance remains visible even after slow loading or a hidden tab.
    setCameraMode("pour", true);
    introDrop = { elapsed: 0, next: 0, count: paperSettings.count };

  }

  info.textContent = "";
  if (debugFrame === null) updateChoiceNotice();
}

// The actual seven paper meshes participate in the intro; no duplicate
// display-only papers or new drawings are created. Physics activates only
// when each paper leaves the gift.
function startGiftIntro() {
  const introPapers = [];
  for (let i = 0; i < paperSettings.count; i++) {
    const p = spawnPaper(initialPaperPosition(i), false);
    setPaperBodyDynamic(p, false);
    introPapers.push(p);
  }
  document.body.classList.add("gift-intro");
  giftIntro = createGiftIntro({
    scene, camera, canvas: renderer.domElement, papers: introPapers,
    animData, flatSize, closedScale, crumpleCenter, collisionRadius, boxScale: giftBoxScale,
    onPhase(phase) {
      if (phase === "lifting") setCameraMode("pour");
    },
    release(paper, landingIndex, exitVelocity) {
      // Release at the exact position/orientation used by the animated box.
      setPaperBodyDynamic(paper, true);
      syncBodyToMesh(paper);
      // Preserve the actual outgoing momentum from the moving box.
      // Slight lateral variation keeps the landing positions from stacking.
      const target = initialPaperPosition(landingIndex);
      const flight = Math.sqrt(2 * Math.max(.15, paper.body.position.y - restCenterY) / 7);
      const narrow = camera.aspect < .9;
      // Preserve momentum but bias towards seven distinct in-frame landing
      // locations rather than letting the pour's lateral impulse dominate.
      const lateralMomentum = narrow ? .26 : .72;
      const vx = exitVelocity ? exitVelocity.x * lateralMomentum + (target.x - paper.body.position.x) / flight * (1 - lateralMomentum) : (target.x - paper.body.position.x) / flight;
      const vz = exitVelocity ? exitVelocity.z * (narrow ? .42 : .70) + (target.z - paper.body.position.z) / flight * (narrow ? .58 : .30) : (target.z - paper.body.position.z) / flight;
      const lateralSpeed = narrow ? 1.45 : 2.8;
      paper.body.velocity.set(
        Math.max(-lateralSpeed, Math.min(lateralSpeed, vx)),
        exitVelocity ? Math.max(-4.5, Math.min(1, exitVelocity.y)) : 0,
        Math.max(-2.4, Math.min(2.4, vz)),
      );
      paper.body.angularVelocity.set(randomRange(-2.2, 2.2), randomRange(-1.4, 1.4), randomRange(-2.2, 2.2));
      paper.state = "rolling";
      paper.time = 0;
      paper.throw = { settleTimer: 0 };
    },
    complete(skip) {
      setCameraMode(skip ? "floor" : "pour", skip);
      if (skip) {
        // Keep exactly the same participants even if the user skips mid-pour.
        for (let i = 0; i < introPapers.length; i++) {
          const p = introPapers[i];
          p.mesh.position.copy(initialPaperPosition(i));
          p.mesh.rotation.set(0, Math.PI + randomRange(-.25, .25), 0);
          p.mesh.scale.setScalar(closedScale);
          setPaperRevealed(p, false);
          p.frameIdx = animData.frameCount - 1;
          updatePaperFrame(p, animData, p.frameIdx);
          setPaperBodyDynamic(p, true);
          p.body.velocity.set(0, 0, 0);
          p.body.angularVelocity.set(0, 0, 0);
          syncBodyToMesh(p);
          p.state = "closed";
          p.homePosition.copy(p.mesh.position);
          p.homeRotation.copy(p.mesh.rotation);
          p.time = 0;
        }
      }
      giftIntro = null;
      document.body.classList.remove("gift-intro");
      updateChoiceNotice();
      if (showGui) syncPaperCount();
    },
  });
}

function updateChoiceNotice() {
  if (debugFrame !== null || choiceNotice !== "pending" || giftIntro || introDrop || !papers.length) return;
  if (!papers.every(p => p.state === "closed" || (p.state === "rolling" && isOnGround(p.body)))) return;
  choiceNotice = "shown";
  setCameraMode("floor");
  const title = "Escolha bem.";
  const detail = "O primeiro papel que você tocar será seu amigo secreto da L’Ordre.";
  setSceneCaption(title, detail, "bottom");
  announceScene(title + " " + detail);
}
function announceScene(message) {
  gestureStatus.textContent = message;
  renderer.domElement.setAttribute("aria-label", message);
}
renderer.domElement.tabIndex = 0;
renderer.domElement.addEventListener("keydown", (event) => {
  if (event.key === "Escape" && activePaper) {
    event.preventDefault();
    startDiscard(activePaper);
    activePaper = null;
    document.body.classList.remove("letter-open");
    announceScene("Escolha e toque em um papel.");
  }
});
reduceMotion.addEventListener("change", (event) => {
  if (event.matches) giftIntro?.skip();
});

function updateIntroDrop(dt) {
  if (!introDrop || document.hidden) return;
  introDrop.elapsed += Math.min(dt, 0.05);
  if (introDrop.elapsed < INTRO_DELAY + introDrop.next * INTRO_STAGGER) return;

  const pos = initialPaperPosition(introDrop.next);
  // Intersect the camera ray above the top edge with this paper's Z plane.
  // This avoids spawning far above/behind the camera on narrow screens.
  camera.updateMatrixWorld();
  const ray = new THREE.Vector3(0, 1.14, 0.5).unproject(camera).sub(camera.position);
  const factor = Math.abs(ray.z) > 1e-6 ? (pos.z - camera.position.z) / ray.z : -1;
  const topY = factor > 0 ? camera.position.y + ray.y * factor : 2.6;
  const dropHeight = Math.max(1.4, topY - (pos.y + crumpleCenter.y * closedScale) + collisionRadius);
  spawnPaper(pos, true, dropHeight);
  introDrop.next++;
  if (introDrop.next >= introDrop.count) introDrop = null;
}

function initialPaperPosition(i) {
  if (i < PAPER_OFFSETS.length) {
    const raw = PAPER_OFFSETS[i];
    const bounds = getThrowBounds(restCenterY, raw[2]);
    const x = raw[0] * Math.min(1, camera.aspect / .80);
    return new THREE.Vector3(Math.max(bounds.minX, Math.min(bounds.maxX, x)), restMeshY, raw[2]);
  }
  return randomSpawnPosition();
}

function randomSpawnPosition() {
  const bounds = getThrowBounds();
  const margin = collisionRadius * 1.3;
  const pos = new THREE.Vector3(0, restMeshY, 0);
  // 既存の紙と重ならない位置を探す (見つからなければ最後の候補で妥協)
  for (let attempt = 0; attempt < 40; attempt++) {
    //pos.x = randomRange(bounds.minX + margin, bounds.maxX - margin);
    //pos.z = randomRange(bounds.minZ + margin, bounds.maxZ - margin);
    const clear = papers.every((p) => {
      const dx = p.body.position.x - pos.x;
      const dz = p.body.position.z - pos.z;
      return dx * dx + dz * dz > (collisionRadius * 2.4) ** 2;
    });
    if (clear) break;
  }
  return pos;
}

let spawnCounter = 0;

function spawnPaper(position, dropIn, dropHeight = randomRange(0.8, 1.2)) {
  const maxFrame = animData.frameCount - 1;
  // デザイン (KIFFMA / HACHIDORI) を交互に割り当てる
  const base = createPaper(animData, spawnCounter++ % PAPER_DESIGNS.length);
  base.mesh.castShadow = true;
  base.mesh.rotation.set(
    0,
    Math.PI + randomRange(-0.25, 0.25),
    randomRange(-0.18, 0.18),
  );
  base.mesh.position.copy(position);
  base.mesh.scale.setScalar(closedScale);
  scene.add(base.mesh);
  const body = createPaperBody(base);

  const paper = {
    ...base,
    body,
    frameIdx: maxFrame,
    state: "closed",
    time: 0,
    homePosition: base.mesh.position.clone(),
    homeRotation: base.mesh.rotation.clone(),
    start: null,
    target: null,
    throw: null,
  };
  updatePaperFrame(paper, animData, maxFrame);
  papers.push(paper);

  // 記事用 (?debug=physics): 衝突球をワイヤーフレームで可視化
  if (debugPhysics) {
    const wire = new THREE.Mesh(
      new THREE.SphereGeometry(collisionRadius, 16, 12),
      new THREE.MeshBasicMaterial({ color: 0x00b566, wireframe: true }),
    );
    scene.add(wire);
    paper.debugSphere = wire;
  }

  if (dropIn) {
    // 上から落として登場させる
    paper.state = "rolling";
    paper.throw = { settleTimer: 0 };
    body.position.y += dropHeight;
    body.angularVelocity.set(
      randomRange(-1.5, 1.5),
      randomRange(-0.5, 0.5),
      randomRange(-1.5, 1.5),
    );
    syncMeshToBody(paper);
  }
  return paper;
}

function removeOnePaper() {
  // 開いている・掴んでいる・アニメ中の紙は消さない
  let idx = -1;
  for (let i = papers.length - 1; i >= 0; i--) {
    const p = papers[i];
    if (
      p === activePaper ||
      p.state === "grabbed" ||
      p.state === "opening" ||
      p.state === "open" ||
      p.state === "discarding"
    ) {
      continue;
    }
    idx = i;
    break;
  }
  if (idx === -1) {
    for (let i = papers.length - 1; i >= 0; i--) {
      if (papers[i].state === "grabbed") continue;
      idx = i;
      break;
    }
  }
  if (idx === -1) return false;

  const p = papers[idx];
  if (p === activePaper) activePaper = null;
  if (pointerState && pointerState.paper === p) pointerState.paper = null;
  if (p.debugSphere) scene.remove(p.debugSphere);
  scene.remove(p.mesh);
  p.mesh.geometry.dispose();
  physicsWorld.removeBody(p.body);
  papers.splice(idx, 1);
  return true;
}

function syncPaperCount() {
  if (!animData || giftIntro) return;
  const target = Math.round(paperSettings.count);
  while (papers.length > target && removeOnePaper()) {
    // removeOnePaper が false を返したら打ち切り
  }
  while (papers.length < target) {
    spawnPaper(randomSpawnPosition(), true);
  }
}

// ==================================================
// ポインタ操作 — クリックで開閉 / ドラッグで掴んで投げる
// ==================================================
const raycaster = new THREE.Raycaster();
const pointer = new THREE.Vector2();
const grabPlane = new THREE.Plane();
const grabHitPoint = new THREE.Vector3();
let pointerState = null;

renderer.domElement.style.touchAction = "none";

function updatePointer(e) {
  pointer.x = (e.clientX / window.innerWidth) * 2 - 1;
  pointer.y = -(e.clientY / window.innerHeight) * 2 + 1;
}

function pickPaper(e) {
  updatePointer(e);
  raycaster.setFromCamera(pointer, camera);
  const hit = raycaster.intersectObjects(papers.map((p) => p.mesh));
  if (hit.length) return papers.find((p) => p.mesh === hit[0].object) || null;
  if (e.pointerType !== "touch") return null;
  // Smaller, physically consistent paper balls still get generous touch
  // targets. Only use this fallback when no actual geometry was hit.
  let nearest = null, best = Infinity;
  for (const p of papers) {
    if (!p.mesh.visible || !isGrabbable(p)) continue;
    const center = new THREE.Vector3(p.body.position.x, p.body.position.y, p.body.position.z);
    center.project(camera);
    const distance = Math.hypot((center.x - pointer.x) * window.innerWidth / 2,
      (center.y - pointer.y) * window.innerHeight / 2);
    if (distance < 25 && distance < best) { nearest = p; best = distance; }
  }
  return nearest;
}

function isGrabbable(paper) {
  return paper.state === "closed" || paper.state === "rolling";
}

renderer.domElement.addEventListener("pointerdown", (e) => {
  if (!animData || giftIntro || pointerState || (debugFrame === null && choiceNotice === "pending")) return;
  const p = pickPaper(e);
  pointerState = {
    paper: p,
    pointerId: e.pointerId,
    startX: e.clientX,
    startY: e.clientY,
    grabbing: false,
  };
  try {
    renderer.domElement.setPointerCapture(e.pointerId);
  } catch {
    // 合成イベントなど pointerId が有効でない場合は無視
  }

  // 転がっている最中の紙はすぐキャッチできる
  if (p && p.state === "rolling" && choiceNotice !== "shown") beginGrab(p, e);
});

renderer.domElement.addEventListener("pointermove", (e) => {
  if (!pointerState) {
    updateHoverCursor(e);
    return;
  }
  if (e.pointerId !== pointerState.pointerId) return;

  if (!pointerState.grabbing) {
    const p = pointerState.paper;
    const moved = Math.hypot(
      e.clientX - pointerState.startX,
      e.clientY - pointerState.startY,
    );
    if (p && isGrabbable(p) && moved > CLICK_DRAG_THRESHOLD_PX) {
      beginGrab(p, e);
    }
  }
  if (pointerState.grabbing) updateGrabTarget(pointerState.paper, e);
});

renderer.domElement.addEventListener("pointerup", (e) => {
  if (!pointerState || e.pointerId !== pointerState.pointerId) return;
  if (pointerState.grabbing) {
    releaseGrab(pointerState.paper, true);
  } else {
    handleClick(e);
  }
  pointerState = null;
});

renderer.domElement.addEventListener("pointercancel", (e) => {
  if (!pointerState || e.pointerId !== pointerState.pointerId) return;
  if (pointerState.grabbing) releaseGrab(pointerState.paper, false);
  pointerState = null;
});

function updateHoverCursor(e) {
  if (!animData || giftIntro) return;
  const p = pickPaper(e);
  renderer.domElement.style.cursor = p
    ? isGrabbable(p) ? "grab" : "pointer"
    : "";
}

function handleClick(e) {
  const p = pickPaper(e);
  const previousActive = activePaper;
  if (previousActive) {
    startDiscard(previousActive);
    activePaper = null;
    document.body.classList.remove("letter-open");
    announceScene("Escolha e toque em um papel.");
  }

  // Tapping the open letter or the empty stage closes the letter without
  // any on-screen close control. A different settled paper can open next.
  if (!p || previousActive === p) return;
  // During the first-choice notice, a simple tap selects a grounded ball
  // even if it has not quite finished its final rolling animation.
  if (choiceNotice === "shown" && p.state === "rolling" && isOnGround(p.body)) {
    finishRollingPaper(p, animData.frameCount - 1);
  }
  if (p.state !== "closed") return;

  if (choiceNotice === "shown") {
    choiceNotice = "dismissed";
    setSceneCaption();
  }
  startOpen(p);
  activePaper = p;
  document.body.classList.add("letter-open");
  announceScene("Wishlist aberta. Toque na carta ou fora dela para fechar.");
}

function beginGrab(paper, e) {
  pointerState.grabbing = true;
  paper.state = "grabbed";
  paper.time = 0;

  const body = paper.body;
  body.type = CANNON.Body.KINEMATIC;
  body.mass = 0;
  body.updateMassProperties();
  body.velocity.set(0, 0, 0);
  body.angularVelocity.set(0, 0, 0);
  // 掴んでいる間も他の紙玉を押しのけられるよう衝突は有効のまま
  body.collisionFilterGroup = 1;
  body.collisionFilterMask = 1;
  body.wakeUp();

  paper.grab = {
    target: new THREE.Vector3(
      body.position.x,
      restCenterY + GRAB_LIFT,
      body.position.z,
    ),
  };
  updateGrabTarget(paper, e);
  renderer.domElement.style.cursor = "grabbing";
}

function updateGrabTarget(paper, e) {
  updatePointer(e);
  raycaster.setFromCamera(pointer, camera);
  grabPlane.normal.set(0, 1, 0);
  grabPlane.constant = -(restCenterY + GRAB_LIFT);
  if (!raycaster.ray.intersectPlane(grabPlane, grabHitPoint)) return;

  const initial = getThrowBounds(restCenterY + GRAB_LIFT, grabHitPoint.z);
  const z = Math.max(initial.minZ, Math.min(initial.maxZ, grabHitPoint.z));
  const bounds = getThrowBounds(restCenterY + GRAB_LIFT, z);
  paper.grab.target.set(
    Math.max(bounds.minX, Math.min(bounds.maxX, grabHitPoint.x)),
    restCenterY + GRAB_LIFT,
    z,
  );
}

function releaseGrab(paper, withThrow) {
  const body = paper.body;
  let vx = withThrow ? body.velocity.x : 0;
  let vz = withThrow ? body.velocity.z : 0;
  const speed = Math.hypot(vx, vz);
  if (speed > THROW_MAX_SPEED) {
    const k = THROW_MAX_SPEED / speed;
    vx *= k;
    vz *= k;
  }

  body.type = CANNON.Body.DYNAMIC;
  body.mass = PAPER_MASS;
  body.updateMassProperties();
  body.velocity.set(vx, 0, vz);
  // 進行方向に転がる向きの回転を付ける
  body.angularVelocity.set(
    (vz / collisionRadius) * 0.6,
    0,
    (-vx / collisionRadius) * 0.6,
  );
  body.wakeUp();

  paper.state = "rolling";
  paper.time = 0;
  paper.throw = { settleTimer: 0 };
  renderer.domElement.style.cursor = "grab";
}

function startOpen(paper) {
  setCameraMode("reveal");
  setPaperRevealed(paper, true);
  setPaperBodyDynamic(paper, false);
  syncMeshToBody(paper);
  paper.state = "opening";
  paper.time = 0;
  paper.start = captureTransform(paper);
  const pose = computeOpenPose();
  paper.target = {
    position: pose.position,
    quaternion: pose.quaternion,
    scale: pose.scale,
    frameIdx: animSettings.openFrame,
  };
}

function startDiscard(paper) {
  if (paper.state === "discarding" || paper.state === "rolling") return;
  setCameraMode("floor");
  setSceneCaption();

  // 開いた紙はカメラ手前にあるので、必ず奥(ステージ側)へ向けて捨てる
  const dir = new THREE.Vector3(
    randomRange(-1, 1),
    0,
    randomRange(-1.3, -0.45),
  );
  dir.normalize();

  paper.state = "discarding";
  paper.time = 0;
  paper.start = captureTransform(paper);
  setPaperBodyDynamic(paper, true);
  syncBodyToMesh(paper);
  paper.body.velocity.set(
    dir.x * randomRange(1.4, 2.0),
    randomRange(0.5, 0.9),
    dir.z * randomRange(1.4, 2.0),
  );
  paper.body.angularVelocity.set(
    randomRange(-2.4, 2.4),
    randomRange(-0.8, 0.8),
    randomRange(-2.4, 2.4),
  );
  paper.throw = {
    settleTimer: 0,
  };
}

// ==================================================
// アニメーション再生
// ==================================================
const FPS = 24;
const FRAME_DURATION = 1.0 / FPS;
let prevTime = null;

function startAnimation() {
  prevTime = performance.now() / 1000;
  renderer.setAnimationLoop(tick);
}

function tick() {
  const now = performance.now() / 1000;
  const dt = now - prevTime;
  prevTime = now;

  if (!animData) return;

  updateCameraMotion(dt);
  if (giftIntro && !document.hidden) giftIntro.update(dt);
  updateIntroDrop(dt);
  physicsWorld.step(PHYSICS_STEP, Math.min(dt, 0.05), 3);
  applyPhysicsBounds(dt);

  for (const p of papers) {
    updatePaperMotion(p, dt);
  }
  keepRenderedPapersInFrame();
  updateCampaignOcclusion();
  updateChoiceNotice();

  if (debugPhysics) {
    for (const p of papers) {
      if (!p.debugSphere) continue;
      p.debugSphere.position.set(
        p.body.position.x,
        p.body.position.y,
        p.body.position.z,
      );
    }
  }

  composer.render();
}

function updatePaperMotion(paper, dt) {
  const maxFrame = animData.frameCount - 1;

  if (paper.state === "opening") {
    paper.time += dt * animSettings.speed;
    const t = clamp01(paper.time / OPEN_DURATION);
    const e = easeOutCubic(t);
    const openEase = easeInCubic(t);

    paper.mesh.position.lerpVectors(
      paper.start.position,
      paper.target.position,
      e,
    );
    paper.mesh.quaternion.slerpQuaternions(
      paper.start.quaternion,
      paper.target.quaternion,
      e,
    );
    paper.mesh.scale.setScalar(lerp(paper.start.scale, paper.target.scale, e));

    paper.frameIdx = lerp(
      paper.start.frameIdx,
      paper.target.frameIdx,
      openEase,
    );
    updatePaperFrame(paper, animData, paper.frameIdx);

    if (t >= 1) {
      paper.state = "open";
      paper.frameIdx = paper.target.frameIdx;
      paper.mesh.position.copy(paper.target.position);
      paper.mesh.quaternion.copy(paper.target.quaternion);
      paper.mesh.scale.setScalar(paper.target.scale);
      syncBodyToMesh(paper);
      updatePaperFrame(paper, animData, paper.frameIdx);
      if (paper === activePaper) {
        const name = PAPER_DESIGNS[paper.designIndex]?.name;
        if (name) {
          setSceneCaption("Você tirou", name, "result");
          announceScene("Você tirou " + name + ". Toque na carta ou fora dela para fechar.");
        }
      }
    }
    return;
  }

  if (paper.state === "discarding") {
    paper.time += dt * animSettings.speed;
    const t = clamp01(paper.time / DISCARD_DURATION);
    const closeEase = easeOutCubic(t);
    const scale = lerp(paper.start.scale, closedScale, closeEase);

    paper.frameIdx = lerp(paper.start.frameIdx, maxFrame, closeEase);
    syncMeshToBody(paper, scale);
    updatePaperFrame(paper, animData, paper.frameIdx);

    if (t >= 1) {
      setPaperRevealed(paper, false);
      paper.state = "rolling";
      paper.time = 0;
      paper.frameIdx = maxFrame;
      updatePaperFrame(paper, animData, paper.frameIdx);
    }
    return;
  }

  if (paper.state === "grabbed") {
    const body = paper.body;
    const target = paper.grab.target;
    // ポインタ位置へバネ状に追従する速度を与える (KINEMATIC なので
    // step() が速度から位置を積分し、他の紙玉も自然に押しのけられる)
    let vx = (target.x - body.position.x) * GRAB_STIFFNESS;
    let vy = (target.y - body.position.y) * GRAB_STIFFNESS;
    let vz = (target.z - body.position.z) * GRAB_STIFFNESS;
    const speed = Math.hypot(vx, vy, vz);
    if (speed > GRAB_MAX_SPEED) {
      const k = GRAB_MAX_SPEED / speed;
      vx *= k;
      vy *= k;
      vz *= k;
    }
    body.velocity.set(vx, vy, vz);
    syncMeshToBody(paper);
    return;
  }

  if (paper.state === "rolling") {
    paper.time += dt;
    const grounded = isOnGround(paper.body);
    // 転がり抵抗は接地中のみ — 空中では自然に飛ぶ
    if (grounded) applyRollingResistance(paper.body, dt);
    syncMeshToBody(paper);
    const speed =
      paper.body.velocity.lengthSquared() +
      paper.body.angularVelocity.lengthSquared() * 0.02;
    paper.throw.settleTimer = grounded && speed < ROLL_SETTLE_SPEED
      ? paper.throw.settleTimer + dt
      : 0;

    if (paper.throw.settleTimer > 0.35) {
      finishRollingPaper(paper, maxFrame);
    }
    return;
  }

  if (paper.state === "closed") {
    if (isOnGround(paper.body)) applyRollingResistance(paper.body, dt);
    syncMeshToBody(paper);
  }
}

// ==================================================
// リサイズ対応
// ==================================================
window.addEventListener("resize", () => {
  camera.aspect = window.innerWidth / window.innerHeight;
  paintWallBranding();
  camera.updateProjectionMatrix();
  renderer.setSize(window.innerWidth, window.innerHeight);
  composer.setSize(window.innerWidth, window.innerHeight);
  updateOpenPose();
});

// Local-only art proofing, enabled with ?teste=1.
if (new URLSearchParams(location.search).get("teste") === "1") {
  const panel = document.getElementById("asset-test");
  panel.style.display = "block";
  const status = document.getElementById("asset-test-status");
  for (const [id, kind] of [["paper-texture-file", "blank"], ["letter-art-file", "letter"]]) {
    document.getElementById(id).addEventListener("change", async (e) => {
      const file = e.target.files[0];
      if (!file) return;
      try {
        const size = await setTestPaperImage(kind, file);
        status.textContent = file.name + " · " + size.width + " × " + size.height + " · aplicada";
      } catch (err) { status.textContent = err.message; }
    });
  }
}

// レンダーループを先に開始（データロード中も背景を描画）
startAnimation();

init().catch((err) => {
  console.error(err);
  info.textContent = "Não foi possível carregar os papéis. Atualize a página.";
});

