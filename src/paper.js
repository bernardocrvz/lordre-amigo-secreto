import * as THREE from "three";

// V1: carta demonstrativa, sem nomes nem resultados reais.
// Para usar uma arte de Photoshop, defina image com o caminho relativo à raiz.
export const PAPER_DESIGNS = [
  { image: "wishlist-caio.webp", name: "Caio Scarpa" },
  { image: "wishlist-dalla.webp", name: "R.Dalla" },
  { image: "wishlist-greick.webp", name: "Márcio Greick" },
  { image: "wishlist-iguinho.webp", name: "Igor Santiago" },
  { image: "wishlist-ju-vessani.webp", name: "Ju Vessani" },
  { image: "wishlist-nathan-cabral.webp", name: "Nathan Cabral" },
  { image: "wishlist-pdr.webp", name: "PDR" },
];
const TEX_W = 1024;
const TEX_H = 1400;
const designStates = [];

function drawStaticLayer(ctx) {
  ctx.fillStyle = "#F5F3EE";
  ctx.fillRect(0, 0, TEX_W, TEX_H);
  ctx.strokeStyle = "#980406";
  ctx.lineWidth = 3;
  ctx.strokeRect(55, 55, TEX_W - 110, TEX_H - 110);
  ctx.lineWidth = 1.5;
  ctx.strokeRect(67, 67, TEX_W - 134, TEX_H - 134);
  ctx.fillStyle = "#980406";
  ctx.textAlign = "center";
  ctx.font = 'bold 30px Georgia, serif';
  ctx.fillText("L’ORDRE · NOËL 2026", TEX_W / 2, 160);
  ctx.font = '700 112px "Caveat", cursive';
  ctx.fillText("Amigo Secreto", TEX_W / 2, 290);
  ctx.font = '48px Georgia, serif';
  ctx.fillText("Sua carta de Natal", TEX_W / 2, 405);
  ctx.fillStyle = "#e9e5dc";
  ctx.fillRect(280, 480, 464, 430);
  ctx.fillStyle = "#FDFBF7";
  ctx.fillRect(297, 497, 430, 340);
  ctx.fillStyle = "#980406";
  ctx.font = '38px "Caveat", cursive';
  ctx.fillText("Espaço para a Polaroid", TEX_W / 2, 675);
  ctx.font = 'bold 43px Georgia, serif';
  ctx.fillText("Wishlist de Natal", TEX_W / 2, 1000);
  ctx.fillStyle = "#252525";
  ctx.font = '36px Georgia, serif';
  ctx.fillText("Carta demonstrativa", TEX_W / 2, 1070);
  ctx.fillText("Nenhum resultado real foi sorteado.", TEX_W / 2, 1130);
  ctx.fillStyle = "#980406";
  ctx.font = '40px "Caveat", cursive';
  ctx.fillText("Com carinho, L’Ordre", TEX_W / 2, 1250);
}

// Two shared surfaces: neutral paper while crumpled; artwork only on reveal.
const surfaces = {};
function getSurface(kind) {
  if (surfaces[kind]) return surfaces[kind];
  const canvas = document.createElement("canvas");
  canvas.width = TEX_W;
  canvas.height = TEX_H;
  const ctx = canvas.getContext("2d");
  const texture = new THREE.CanvasTexture(canvas);
  texture.colorSpace = THREE.SRGBColorSpace;
  texture.rotation = Math.PI;
  texture.center.set(0.5, 0.5);
  texture.repeat.set(1, -1);
  texture.anisotropy = 4;
  const material = new THREE.MeshStandardMaterial({
    map: texture, roughness: 0.9, metalness: 0, side: THREE.DoubleSide,
  });
  const state = { canvas, ctx, texture, material, image: null };
  const redraw = () => {
    ctx.fillStyle = "#F5F3EE";
    ctx.fillRect(0, 0, TEX_W, TEX_H);
    if (kind.startsWith("letter") && !state.image) drawStaticLayer(ctx);
    if (state.image) {
      const scale = Math.min(TEX_W / state.image.width, TEX_H / state.image.height);
      const w = state.image.width * scale, h = state.image.height * scale;
      ctx.drawImage(state.image, (TEX_W - w) / 2, (TEX_H - h) / 2, w, h);
    }
    texture.needsUpdate = true;
  };
  state.redraw = redraw;
  surfaces[kind] = state;
  redraw();
  // Default test assets, loaded automatically on the public demo.
  const defaultImage = new Image();
  state.ready = new Promise((resolve) => {
    defaultImage.onload = () => {
      if (!state.image) {
        state.image = defaultImage;
        redraw();
      }
      resolve(true);
    };
    defaultImage.onerror = () => {
      console.warn("Não foi possível carregar a arte padrão:", kind);
      resolve(false);
    };
  });
  const filename = kind === "blank" ? "textura.webp" : PAPER_DESIGNS[Number(kind.split(":")[1]) || 0].image;
  defaultImage.src = new URL("../assets/" + filename, import.meta.url).href;
  if (kind.startsWith("letter") && document.fonts) document.fonts.ready.then(redraw);
  return state;
}
function getDesignMaterial() { return getSurface("blank").material; }
export function preloadDefaultPaperImages() {
  return Promise.all([getSurface("blank").ready, ...PAPER_DESIGNS.map((_, i) => getSurface("letter:" + i).ready)]);
}
export function setPaperRevealed(paper, revealed) {
  paper.mesh.material = getSurface(revealed ? "letter:" + paper.designIndex : "blank").material;
}

export async function setTestPaperImage(kind, file) {
  if (!["blank", "letter"].includes(kind)) throw new Error("Tipo de arte inválido.");
  if (!file || !["image/png", "image/jpeg", "image/webp"].includes(file.type)) throw new Error("Escolha um arquivo PNG, JPG ou WebP.");
  const url = URL.createObjectURL(file);
  try {
    const img = new Image();
    img.src = url;
    await img.decode();
    const kinds = kind === "letter" ? PAPER_DESIGNS.map((_, i) => "letter:" + i) : ["blank"];
    for (const key of kinds) { const state = getSurface(key); state.image = img; state.redraw(); }
    return { width: img.naturalWidth, height: img.naturalHeight };
  } finally { URL.revokeObjectURL(url); }
}

/**
 * animation.json のデータから Three.js のメッシュを作る
 * designIndex で紙面デザイン (PAPER_DESIGNS) を選ぶ
 * 戻り値: { mesh, positionAttr, normalAttr }
 */
export function createPaper(animData, designIndex = 0) {
  const { vertexCount, indices, uvs, positions, normals } = animData;

  const geometry = new THREE.BufferGeometry();

  // ===== 頂点位置（最初のフレームで初期化）=====
  // 毎フレーム書き換える前提なので Float32Array を直接持つ
  const positionArray = new Float32Array(vertexCount * 3);
  for (let i = 0; i < vertexCount * 3; i++) {
    positionArray[i] = positions[i]; // フレーム0
  }
  const positionAttr = new THREE.BufferAttribute(positionArray, 3);
  positionAttr.setUsage(THREE.DynamicDrawUsage); // 頻繁に更新される
  geometry.setAttribute("position", positionAttr);

  // ===== 法線 =====
  const normalArray = new Float32Array(vertexCount * 3);
  for (let i = 0; i < vertexCount * 3; i++) {
    normalArray[i] = normals[i];
  }
  const normalAttr = new THREE.BufferAttribute(normalArray, 3);
  normalAttr.setUsage(THREE.DynamicDrawUsage);
  geometry.setAttribute("normal", normalAttr);

  // ===== UV =====
  const uvArray = new Float32Array(uvs.length);
  for (let i = 0; i < uvs.length; i++) {
    uvArray[i] = uvs[i];
  }
  geometry.setAttribute("uv", new THREE.BufferAttribute(uvArray, 2));

  // ===== インデックス =====
  // 140頂点なので Uint16 で十分
  const indexArray = new Uint16Array(indices);
  geometry.setIndex(new THREE.BufferAttribute(indexArray, 1));

  const mesh = new THREE.Mesh(geometry, getDesignMaterial(designIndex));

  return {
    mesh,
    designIndex,
    positionAttr,
    normalAttr,
  };
}

/**
 * 指定フレーム（小数可）の positions と normals でジオメトリを更新する。
 * 小数の場合は隣接フレーム間を線形補間する。
 */
export function updatePaperFrame(paper, animData, frameIdx) {
  const { vertexCount, frameCount, positions, normals } = animData;
  const { positionAttr, normalAttr } = paper;

  const len = vertexCount * 3;
  const f0 = Math.floor(frameIdx);
  const t = frameIdx - f0;

  const off0 = f0 * len;

  const posArray = positionAttr.array;
  const nrmArray = normalAttr.array;

  if (t < 1e-6) {
    // 整数フレーム — コピーだけ
    for (let i = 0; i < len; i++) {
      posArray[i] = positions[off0 + i];
      nrmArray[i] = normals[off0 + i];
    }
  } else {
    // 小数フレーム — lerp
    const f1 = (f0 + 1) % frameCount;
    const off1 = f1 * len;
    const s = 1 - t;
    for (let i = 0; i < len; i++) {
      posArray[i] = positions[off0 + i] * s + positions[off1 + i] * t;
      nrmArray[i] = normals[off0 + i] * s + normals[off1 + i] * t;
    }
  }

  positionAttr.needsUpdate = true;
  normalAttr.needsUpdate = true;

  paper.mesh.geometry.computeBoundingSphere();
  paper.mesh.geometry.computeBoundingBox();
}

