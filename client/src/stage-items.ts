// 出品物の3Dモデル。素材ファイルを使わず、Three.js の形(回転体・押し出し・手描きのテクスチャ)で組み立てる。
// 1品あたり数百〜数千三角形に抑え、内蔵GPUでも軽く描けるようにしている。
import * as THREE from "three";
import { RoundedBoxGeometry } from "three/examples/jsm/geometries/RoundedBoxGeometry.js";
import type { ItemKind } from "../../shared/src/protocol";
import type { Quality } from "./prefs";

// --- 共通の材質(品ごとに作り直さず使い回す) ---

/**
 * 金属の映り込み用の環境マップ。全体(scene.environment)にかけると床や幕まで
 * 1画素ごとに計算が増えて重いので、金属の材質にだけ付ける。
 */
let envMap: THREE.Texture | null = null;
export function setMetalEnv(tex: THREE.Texture) {
  envMap = tex;
}
/** 金属っぽい材質にだけ環境マップを付ける */
export function applyMetalEnv(root: THREE.Object3D) {
  if (!envMap) return;
  root.traverse((o) => {
    const m = (o as THREE.Mesh).material as THREE.MeshStandardMaterial | undefined;
    if (m && "metalness" in m && m.metalness >= 0.4 && m.envMap !== envMap) {
      m.envMap = envMap;
      m.envMapIntensity = 0.6;
      m.needsUpdate = true;
    }
  });
}

const gold = new THREE.MeshStandardMaterial({ color: 0xd9a944, metalness: 1, roughness: 0.28 });
const darkGold = new THREE.MeshStandardMaterial({ color: 0x9c6f22, metalness: 1, roughness: 0.4 });
const silver = new THREE.MeshStandardMaterial({ color: 0xdfe3ea, metalness: 1, roughness: 0.22 });
const wax = new THREE.MeshStandardMaterial({ color: 0xf3ead2, roughness: 0.65 });
// 炎はトーンマップをかけず、明るい色のまま見せる
const flameMat = new THREE.MeshBasicMaterial({ color: 0xff8a1e, transparent: true, opacity: 0.9, toneMapped: false });
const flameCore = new THREE.MeshBasicMaterial({ color: 0xffe9a0, toneMapped: false });

/** 回転体(lathe)を [半径, 高さ] の点列から作る */
function lathe(points: [number, number][], segments = 24): THREE.LatheGeometry {
  return new THREE.LatheGeometry(points.map(([r, y]) => new THREE.Vector2(r, y)), segments);
}

function canvasTexture(w: number, h: number, draw: (g: CanvasRenderingContext2D) => void): THREE.CanvasTexture {
  const c = document.createElement("canvas");
  c.width = w;
  c.height = h;
  draw(c.getContext("2d")!);
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  return t;
}

// --- 手描きのテクスチャ(初回だけ作る) ---

let watchFaceTex: THREE.Texture | null = null;
function watchFace(): THREE.Texture {
  return (watchFaceTex ??= canvasTexture(256, 256, (g) => {
    const grd = g.createRadialGradient(128, 110, 20, 128, 128, 128);
    grd.addColorStop(0, "#fffaf0");
    grd.addColorStop(1, "#e9dcc0");
    g.fillStyle = grd;
    g.fillRect(0, 0, 256, 256);
    g.strokeStyle = "#6b4b1f";
    g.lineWidth = 4;
    g.beginPath();
    g.arc(128, 128, 118, 0, Math.PI * 2);
    g.stroke();
    g.fillStyle = "#2b2116";
    g.font = "bold 30px serif";
    g.textAlign = "center";
    g.textBaseline = "middle";
    const roman = ["XII", "I", "II", "III", "IV", "V", "VI", "VII", "VIII", "IX", "X", "XI"];
    roman.forEach((r, i) => {
      const a = (i / 12) * Math.PI * 2 - Math.PI / 2;
      g.save();
      g.translate(128 + Math.cos(a) * 92, 128 + Math.sin(a) * 92);
      g.font = `bold ${r.length > 2 ? 20 : 26}px serif`;
      g.fillText(r, 0, 0);
      g.restore();
    });
    // 針(10時10分)
    g.lineCap = "round";
    g.strokeStyle = "#1d1610";
    g.lineWidth = 7;
    g.beginPath();
    g.moveTo(128, 128);
    g.lineTo(128 + Math.cos(-2.6) * 55, 128 + Math.sin(-2.6) * 55);
    g.stroke();
    g.lineWidth = 4;
    g.beginPath();
    g.moveTo(128, 128);
    g.lineTo(128 + Math.cos(-0.52) * 80, 128 + Math.sin(-0.52) * 80);
    g.stroke();
    g.fillStyle = "#b8862b";
    g.beginPath();
    g.arc(128, 128, 8, 0, Math.PI * 2);
    g.fill();
  }));
}

let paintingTex: THREE.Texture | null = null;
function painting(): THREE.Texture {
  return (paintingTex ??= canvasTexture(192, 256, (g) => {
    // 暗い背景に貴婦人の肖像(油絵ふうの単純な形)
    const bg = g.createRadialGradient(96, 100, 10, 96, 128, 170);
    bg.addColorStop(0, "#5a4a3a");
    bg.addColorStop(1, "#14100c");
    g.fillStyle = bg;
    g.fillRect(0, 0, 192, 256);
    // 肩とドレス
    g.fillStyle = "#3d1630";
    g.beginPath();
    g.moveTo(10, 256);
    g.quadraticCurveTo(30, 170, 96, 165);
    g.quadraticCurveTo(162, 170, 182, 256);
    g.fill();
    g.fillStyle = "#e4c9a8";
    g.beginPath();
    g.moveTo(70, 172);
    g.quadraticCurveTo(96, 200, 122, 172);
    g.lineTo(110, 160);
    g.lineTo(82, 160);
    g.fill();
    // 首飾り
    g.strokeStyle = "#d9b45a";
    g.lineWidth = 3;
    g.beginPath();
    g.arc(96, 168, 20, 0.3, Math.PI - 0.3);
    g.stroke();
    // 顔
    g.fillStyle = "#efd6b8";
    g.beginPath();
    g.ellipse(96, 112, 30, 38, 0, 0, Math.PI * 2);
    g.fill();
    g.fillRect(86, 140, 20, 24);
    // 髪
    g.fillStyle = "#2a1a10";
    g.beginPath();
    g.ellipse(96, 92, 38, 30, 0, Math.PI, Math.PI * 2);
    g.fill();
    g.beginPath();
    g.arc(96, 62, 16, 0, Math.PI * 2);
    g.fill();
    g.fillRect(58, 90, 12, 40);
    g.fillRect(122, 90, 12, 40);
    // 目と口
    g.fillStyle = "#2a1a10";
    g.fillRect(82, 110, 8, 3);
    g.fillRect(102, 110, 8, 3);
    g.fillStyle = "#a8484a";
    g.fillRect(90, 130, 12, 3);
    // ひび割れ風のニス
    const v = g.createLinearGradient(0, 0, 192, 256);
    v.addColorStop(0, "rgba(255,220,150,0.12)");
    v.addColorStop(1, "rgba(0,0,0,0.25)");
    g.fillStyle = v;
    g.fillRect(0, 0, 192, 256);
  }));
}

let featherTex: THREE.Texture | null = null;
function feather(): THREE.Texture {
  return (featherTex ??= canvasTexture(64, 192, (g) => {
    g.clearRect(0, 0, 64, 192);
    // 羽枝
    g.strokeStyle = "rgba(60,150,90,0.9)";
    g.lineWidth = 2;
    for (let y = 30; y < 190; y += 5) {
      const w = 26 * Math.sin((y / 192) * Math.PI);
      g.beginPath();
      g.moveTo(32, y);
      g.lineTo(32 - w, y - 12);
      g.moveTo(32, y);
      g.lineTo(32 + w, y - 12);
      g.stroke();
    }
    // 孔雀の目玉模様
    const eye = (r: number, c: string) => {
      g.fillStyle = c;
      g.beginPath();
      g.ellipse(32, 46, r * 0.8, r, 0, 0, Math.PI * 2);
      g.fill();
    };
    eye(24, "#2d8f5a");
    eye(18, "#d9b03a");
    eye(13, "#1f7fa8");
    eye(7, "#14245a");
    g.strokeStyle = "#e7d7a0";
    g.lineWidth = 2;
    g.beginPath();
    g.moveTo(32, 60);
    g.lineTo(32, 192);
    g.stroke();
  }));
}

// --- 品ごとのモデル ---

function makeWatch(): THREE.Group {
  const g = new THREE.Group();
  // 胴(ふくらみのある円盤を正面に向ける)
  const caseGeo = lathe([[0, -0.09], [0.36, -0.09], [0.42, -0.05], [0.44, 0], [0.42, 0.05], [0.38, 0.08], [0, 0.08]], 40);
  const body = new THREE.Mesh(caseGeo, gold);
  body.rotation.x = Math.PI / 2;
  g.add(body);
  const face = new THREE.Mesh(new THREE.CircleGeometry(0.36, 40), new THREE.MeshStandardMaterial({ map: watchFace(), roughness: 0.35 }));
  face.position.z = 0.082;
  g.add(face);
  // 竜頭と吊り環
  const stem = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.05, 0.12, 12), gold);
  stem.position.y = 0.48;
  const crown = new THREE.Mesh(new THREE.CylinderGeometry(0.075, 0.075, 0.07, 16), darkGold);
  crown.position.y = 0.56;
  const bow = new THREE.Mesh(new THREE.TorusGeometry(0.12, 0.022, 8, 24), gold);
  bow.position.y = 0.7;
  g.add(stem, crown, bow);
  // 鎖(輪を交互に向けて垂らす)
  const link = new THREE.TorusGeometry(0.045, 0.012, 6, 12);
  for (let i = 0; i < 9; i++) {
    const l = new THREE.Mesh(link, gold);
    const t = i / 8;
    l.position.set(0.12 + t * 0.45, 0.78 - Math.sin(t * Math.PI) * 0.35 - t * 0.55, -0.02);
    l.rotation.set(0, i % 2 ? Math.PI / 2 : 0, t * 1.2);
    g.add(l);
  }
  g.scale.setScalar(1.05);
  return g;
}

/** 仮面の形(目の穴つき)を押し出して、顔に沿うよう曲げる */
function makeMask(): THREE.Group {
  const g = new THREE.Group();
  const s = new THREE.Shape();
  s.moveTo(0, -0.18);
  s.bezierCurveTo(0.12, -0.18, 0.2, -0.28, 0.34, -0.22);
  s.bezierCurveTo(0.5, -0.15, 0.56, 0.05, 0.5, 0.18);
  s.bezierCurveTo(0.42, 0.3, 0.2, 0.24, 0.08, 0.2);
  s.bezierCurveTo(0.04, 0.19, 0.02, 0.15, 0, 0.15);
  s.bezierCurveTo(-0.02, 0.15, -0.04, 0.19, -0.08, 0.2);
  s.bezierCurveTo(-0.2, 0.24, -0.42, 0.3, -0.5, 0.18);
  s.bezierCurveTo(-0.56, 0.05, -0.5, -0.15, -0.34, -0.22);
  s.bezierCurveTo(-0.2, -0.28, -0.12, -0.18, 0, -0.18);
  for (const side of [1, -1]) {
    const h = new THREE.Path();
    h.absellipse(0.24 * side, 0.02, 0.11, 0.065, 0, Math.PI * 2, false, side * 0.25);
    s.holes.push(h);
  }
  const geo = new THREE.ExtrudeGeometry(s, { depth: 0.04, bevelEnabled: true, bevelThickness: 0.015, bevelSize: 0.015, bevelSegments: 2, curveSegments: 16 });
  // 顔の丸みに沿って奥へ曲げる
  const pos = geo.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i);
    pos.setZ(i, pos.getZ(i) - x * x * 0.9);
  }
  geo.computeVertexNormals();
  const maskMat = new THREE.MeshStandardMaterial({ color: 0x167a6e, metalness: 0.45, roughness: 0.35 });
  const mask = new THREE.Mesh(geo, maskMat);
  g.add(mask);
  // 縁取りの金の線(目のまわり)
  for (const side of [1, -1]) {
    const rim = new THREE.Mesh(new THREE.TorusGeometry(0.1, 0.012, 6, 24), gold);
    rim.scale.set(1.15, 0.7, 1);
    rim.position.set(0.24 * side, 0.02, 0.07 - 0.24 * 0.24 * 0.9);
    rim.rotation.z = side * 0.25;
    g.add(rim);
  }
  // 宝石
  const jewel = new THREE.Mesh(new THREE.OctahedronGeometry(0.05), new THREE.MeshStandardMaterial({ color: 0x2b66d9, metalness: 0.3, roughness: 0.1 }));
  jewel.position.set(0, 0.2, 0.08);
  g.add(jewel);
  // 孔雀の羽(左上から扇形に)
  const fMat = new THREE.MeshStandardMaterial({ map: feather(), transparent: true, alphaTest: 0.2, side: THREE.DoubleSide, roughness: 0.6 });
  const fGeo = new THREE.PlaneGeometry(0.22, 0.66);
  fGeo.translate(0, 0.33, 0);
  [-0.5, -0.2, 0.1].forEach((a, i) => {
    const f = new THREE.Mesh(fGeo, fMat);
    f.position.set(-0.42 + i * 0.05, 0.16, -0.08);
    f.rotation.set(-0.15, 0.3, a + 0.3);
    g.add(f);
  });
  // 持ち手の棒
  const stick = new THREE.Mesh(new THREE.CylinderGeometry(0.018, 0.018, 0.7, 8), darkGold);
  stick.position.set(0.5, -0.4, -0.12);
  stick.rotation.z = 0.35;
  g.add(stick);
  return g;
}

function makeCandelabra(flames: THREE.Object3D[]): THREE.Group {
  const g = new THREE.Group();
  g.add(new THREE.Mesh(lathe([[0, -0.5], [0.32, -0.5], [0.33, -0.46], [0.24, -0.42], [0.1, -0.36], [0.07, -0.25], [0.11, -0.2], [0.06, -0.15], [0.05, 0.05], [0.09, 0.08], [0.05, 0.12], [0, 0.12]], 24), silver));
  const candle = (x: number, y: number) => {
    const cup = new THREE.Mesh(lathe([[0, 0], [0.04, 0], [0.09, 0.04], [0.1, 0.07], [0.08, 0.07], [0, 0.05]], 16), silver);
    cup.position.set(x, y, 0);
    const c = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.055, 0.34, 12), wax);
    c.position.set(x, y + 0.23, 0);
    const wick = new THREE.Mesh(new THREE.CylinderGeometry(0.006, 0.006, 0.04, 4), new THREE.MeshBasicMaterial({ color: 0x222222 }));
    wick.position.set(x, y + 0.42, 0);
    const f = new THREE.Group();
    const outer = new THREE.Mesh(new THREE.SphereGeometry(0.05, 10, 8), flameMat);
    outer.scale.set(1, 2.2, 1);
    const inner = new THREE.Mesh(new THREE.SphereGeometry(0.02, 8, 6), flameCore);
    inner.scale.set(1, 1.8, 1);
    inner.position.y = -0.015;
    f.add(outer, inner);
    f.position.set(x, y + 0.5, 0);
    flames.push(f);
    g.add(cup, c, wick, f);
  };
  // 左右の腕(曲線の管)
  for (const side of [1, -1]) {
    const curve = new THREE.CubicBezierCurve3(new THREE.Vector3(0, -0.02, 0), new THREE.Vector3(0.2 * side, -0.12, 0), new THREE.Vector3(0.36 * side, -0.02, 0), new THREE.Vector3(0.36 * side, 0.12, 0));
    g.add(new THREE.Mesh(new THREE.TubeGeometry(curve, 16, 0.022, 8), silver));
    candle(0.36 * side, 0.12);
  }
  candle(0, 0.12);
  return g;
}

function makeJewelbox(): THREE.Group {
  const g = new THREE.Group();
  const velvet = new THREE.MeshStandardMaterial({ color: 0x8e1626, roughness: 0.85 });
  const base = new THREE.Mesh(new RoundedBoxGeometry(0.8, 0.34, 0.54, 3, 0.04), velvet);
  base.position.y = -0.1;
  g.add(base);
  // 金の縁と脚
  for (const y of [-0.27, 0.06]) {
    const band = new THREE.Mesh(new RoundedBoxGeometry(0.84, 0.04, 0.58, 2, 0.015), gold);
    band.position.y = y;
    g.add(band);
  }
  for (const x of [-0.36, 0.36]) for (const z of [-0.23, 0.23]) {
    const foot = new THREE.Mesh(new THREE.SphereGeometry(0.05, 10, 8), gold);
    foot.position.set(x, -0.31, z);
    g.add(foot);
  }
  // 少し開いた蓋(後ろの辺を軸に回す)
  const lidPivot = new THREE.Group();
  lidPivot.position.set(0, 0.08, -0.27);
  lidPivot.rotation.x = -0.55;
  const lid = new THREE.Mesh(new RoundedBoxGeometry(0.82, 0.14, 0.56, 3, 0.05), velvet);
  lid.position.set(0, 0.06, 0.27);
  const lidBand = new THREE.Mesh(new RoundedBoxGeometry(0.84, 0.03, 0.58, 2, 0.012), gold);
  lidBand.position.set(0, 0.0, 0.27);
  const clasp = new THREE.Mesh(new THREE.BoxGeometry(0.08, 0.08, 0.02), gold);
  clasp.position.set(0, 0.0, 0.565);
  lidPivot.add(lid, lidBand, clasp);
  g.add(lidPivot);
  // 中からのぞく宝石と真珠
  const gemMat = (c: number) => new THREE.MeshStandardMaterial({ color: c, metalness: 0.2, roughness: 0.05, emissive: c, emissiveIntensity: 0.15 });
  const gems: [number, number, number, number][] = [[-0.18, 0.1, 0.02, 0x46c3ff], [0.05, 0.12, -0.05, 0x3ddc84], [0.22, 0.1, 0.06, 0xff4f7b]];
  for (const [x, y, z, c] of gems) {
    const gem = new THREE.Mesh(new THREE.OctahedronGeometry(0.075, 0), gemMat(c));
    gem.scale.y = 0.7;
    gem.position.set(x, y, z);
    gem.rotation.set(0.4, x * 3, 0.2);
    g.add(gem);
  }
  const pearl = new THREE.MeshStandardMaterial({ color: 0xf6f0e6, roughness: 0.25, metalness: 0.1 });
  for (let i = 0; i < 9; i++) {
    const p = new THREE.Mesh(new THREE.SphereGeometry(0.026, 10, 8), pearl);
    const a = (i / 8) * Math.PI;
    p.position.set(-0.3 + i * 0.07, 0.08 + Math.sin(a) * 0.06, 0.18 - Math.sin(a) * 0.05);
    g.add(p);
  }
  return g;
}

function makePortrait(): THREE.Group {
  const g = new THREE.Group();
  // 額縁: 外形から内側をくり抜いて押し出し、面取りで立体感を出す
  const w = 0.42, h = 0.54, fw = 0.1;
  const outer = new THREE.Shape();
  outer.moveTo(-w - fw, -h - fw);
  outer.lineTo(w + fw, -h - fw);
  outer.lineTo(w + fw, h + fw);
  outer.lineTo(-w - fw, h + fw);
  const hole = new THREE.Path();
  hole.moveTo(-w, -h);
  hole.lineTo(-w, h);
  hole.lineTo(w, h);
  hole.lineTo(w, -h);
  outer.holes.push(hole);
  const frame = new THREE.Mesh(new THREE.ExtrudeGeometry(outer, { depth: 0.04, bevelEnabled: true, bevelThickness: 0.035, bevelSize: 0.035, bevelSegments: 3 }), gold);
  frame.position.z = -0.02;
  g.add(frame);
  // 四隅の飾り
  for (const x of [-1, 1]) for (const y of [-1, 1]) {
    const orn = new THREE.Mesh(new THREE.SphereGeometry(0.055, 10, 8), darkGold);
    orn.scale.z = 0.6;
    orn.position.set(x * (w + fw * 0.5), y * (h + fw * 0.5), 0.07);
    g.add(orn);
  }
  const crest = new THREE.Mesh(new THREE.TorusKnotGeometry(0.05, 0.015, 40, 6, 2, 3), darkGold);
  crest.position.set(0, h + fw + 0.04, 0.03);
  g.add(crest);
  const canvas = new THREE.Mesh(new THREE.PlaneGeometry(w * 2, h * 2), new THREE.MeshStandardMaterial({ map: painting(), roughness: 0.7 }));
  canvas.position.z = 0.01;
  g.add(canvas);
  const back = new THREE.Mesh(new THREE.PlaneGeometry((w + fw) * 2, (h + fw) * 2), new THREE.MeshStandardMaterial({ color: 0x3a2716 }));
  back.position.z = -0.03;
  back.rotation.y = Math.PI;
  g.add(back);
  g.scale.setScalar(0.85);
  return g;
}

function makePerfume(q: Quality): THREE.Group {
  const g = new THREE.Group();
  const glass =
    q === "high"
      ? new THREE.MeshPhysicalMaterial({ color: 0xffe0f0, metalness: 0, roughness: 0.05, transmission: 0.9, thickness: 0.3, ior: 1.5, transparent: true })
      : new THREE.MeshStandardMaterial({ color: 0xffd6ec, metalness: 0.1, roughness: 0.1, transparent: true, opacity: 0.45 });
  const bottle = new THREE.Mesh(lathe([[0, -0.4], [0.2, -0.4], [0.3, -0.3], [0.34, -0.12], [0.3, 0.05], [0.18, 0.16], [0.08, 0.2], [0.07, 0.26], [0, 0.26]], 8), glass);
  g.add(bottle);
  const liquid = new THREE.Mesh(lathe([[0, -0.37], [0.18, -0.37], [0.27, -0.28], [0.3, -0.12], [0.27, -0.02], [0, -0.02]], 8), new THREE.MeshStandardMaterial({ color: 0xd2337a, roughness: 0.2, emissive: 0x4a0a26 }));
  g.add(liquid);
  // 首の金具と霧吹きの玉
  const collar = new THREE.Mesh(new THREE.CylinderGeometry(0.085, 0.085, 0.07, 16), gold);
  collar.position.y = 0.29;
  const nozzle = new THREE.Mesh(new THREE.CylinderGeometry(0.02, 0.02, 0.18, 8), gold);
  nozzle.rotation.z = Math.PI / 2;
  nozzle.position.set(0.1, 0.33, 0);
  const tube = new THREE.Mesh(new THREE.TubeGeometry(new THREE.CatmullRomCurve3([new THREE.Vector3(0.18, 0.33, 0), new THREE.Vector3(0.32, 0.3, 0), new THREE.Vector3(0.4, 0.15, 0)]), 10, 0.015, 6), gold);
  const bulb = new THREE.Mesh(new THREE.SphereGeometry(0.08, 14, 10), new THREE.MeshStandardMaterial({ color: 0x7a1d4a, roughness: 0.6 }));
  bulb.scale.y = 1.3;
  bulb.position.set(0.42, 0.06, 0);
  const tassel = new THREE.Mesh(new THREE.ConeGeometry(0.04, 0.16, 8), gold);
  tassel.position.set(0.42, -0.1, 0);
  g.add(collar, nozzle, tube, bulb, tassel);
  g.position.x = -0.08;
  return g;
}

/**
 * 品ごとのモデル。userData.kind に種類、userData.flames に炎(揺らす用)を入れて返す。
 * 原点は品の中心付近(台座の上に浮かせて回すため)。
 */
export function makeItem(kind: ItemKind, q: Quality): THREE.Object3D {
  const flames: THREE.Object3D[] = [];
  let g: THREE.Group;
  switch (kind) {
    case "watch":
      g = makeWatch();
      break;
    case "mask":
      g = makeMask();
      break;
    case "candle":
      g = makeCandelabra(flames);
      break;
    case "jewelbox":
      g = makeJewelbox();
      break;
    case "portrait":
      g = makePortrait();
      break;
    case "perfume":
      g = makePerfume(q);
      break;
  }
  g.traverse((o) => {
    if ((o as THREE.Mesh).isMesh && !flames.some((f) => f === o.parent)) (o as THREE.Mesh).castShadow = true;
  });
  applyMetalEnv(g);
  const wrap = new THREE.Group(); // 回転・上下の動きは外側に、モデルの向きの調整は内側に
  wrap.add(g);
  wrap.userData.kind = kind;
  wrap.userData.flames = flames;
  return wrap;
}

/** 覆いの品: 紫のビロードをかぶせ、金の飾り紐で結んだ形(中身はわからない) */
export function makeVeiled(): THREE.Object3D {
  const pts: [number, number][] = [[0, 0.5], [0.12, 0.48], [0.2, 0.4], [0.26, 0.2], [0.36, -0.05], [0.5, -0.3], [0.56, -0.45], [0.58, -0.5]];
  const geo = lathe(pts, 48);
  // 裾を波打たせて布らしく
  const pos = geo.attributes.position;
  for (let i = 0; i < pos.count; i++) {
    const x = pos.getX(i), y = pos.getY(i), z = pos.getZ(i);
    const a = Math.atan2(z, x);
    const k = Math.max(0, -y + 0.1) * 0.12;
    const r = 1 + Math.sin(a * 7) * k;
    pos.setXYZ(i, x * r, y + Math.cos(a * 7) * k * 0.3, z * r);
  }
  geo.computeVertexNormals();
  const cloth = new THREE.Mesh(geo, new THREE.MeshStandardMaterial({ color: 0x4b1d5e, roughness: 0.9, side: THREE.DoubleSide }));
  const rope = new THREE.Mesh(new THREE.TorusGeometry(0.22, 0.025, 8, 28), gold);
  rope.rotation.x = Math.PI / 2;
  rope.position.y = 0.26;
  const knot = new THREE.Mesh(new THREE.SphereGeometry(0.06, 12, 8), gold);
  knot.position.set(0, 0.26, 0.22);
  const tassel = new THREE.Mesh(new THREE.ConeGeometry(0.04, 0.2, 8), gold);
  tassel.position.set(0, 0.12, 0.24);
  const g = new THREE.Group();
  g.add(cloth, rope, knot, tassel);
  g.traverse((o) => ((o as THREE.Mesh).castShadow = true));
  applyMetalEnv(g);
  const wrap = new THREE.Group();
  wrap.add(g);
  wrap.userData.flames = [];
  return wrap;
}
