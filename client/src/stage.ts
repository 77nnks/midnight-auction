// 3Dの舞台(Three.js)。見せるだけで、操作はすべて DOM の UI 側に置く(自動プレイで押せるように)。
// WebGL が使えない環境では null を返し、画面は 2D の UI だけで遊べる。
// 画質「低」では、影・ガラスの透過・塵の粒を切り、描画解像度を 1 倍にする。
import * as THREE from "three";
import { RoomEnvironment } from "three/examples/jsm/environments/RoomEnvironment.js";
import type { ItemKind } from "../../shared/src/protocol";
import { getQuality, type Quality } from "./prefs";
import { applyMetalEnv, makeItem, makeVeiled, setMetalEnv } from "./stage-items";
import { Avatar, type Mood, type Person } from "./stage-avatars";

export type { Mood, Person };

export interface Stage {
  /** 台座に今回の出品物を並べる。null は覆いの品(布をかぶせた形で見せる) */
  showLots(lots: (ItemKind | null)[]): void;
  /** 公開: 覆いの品は中身に替わり、落札された品は持ち上がって光り、流れた品は沈む */
  showReveal(lots: ItemKind[], sold: boolean[]): void;
  /** 台座を空にする(待合室・結末) */
  clear(): void;
  /** 奥のひな壇に並ぶ人(番頭を含む)。同じ id の人はそのまま残し、増減だけ反映する */
  setPeople(people: Person[]): void;
  /** 人ごとの身ぶり(封をした・落札した など)。載っていない人は idle */
  setMoods(moods: Record<string, Mood>): void;
  setQuality(q: Quality): void;
}

/** ひな壇の立ち位置(手前の台座の品と重ならないよう、品の間に来る位置) */
const SLOT_X = [-1.45, 1.45, -4.3, 4.3];
const RISER_Z = -2.7;
const RISER_Y = 0.36;

function woodTexture(): THREE.CanvasTexture {
  const c = document.createElement("canvas");
  c.width = 512;
  c.height = 512;
  const g = c.getContext("2d")!;
  for (let i = 0; i < 8; i++) {
    const shade = 40 + ((i * 37) % 18);
    g.fillStyle = `rgb(${shade + 22},${shade},${shade - 12})`;
    g.fillRect(0, i * 64, 512, 64);
    g.strokeStyle = "rgba(0,0,0,0.45)";
    g.lineWidth = 3;
    g.strokeRect(-2, i * 64, 516, 64);
    // 木目
    g.strokeStyle = "rgba(255,220,180,0.05)";
    g.lineWidth = 1;
    for (let k = 0; k < 6; k++) {
      g.beginPath();
      const y = i * 64 + 8 + k * 9;
      g.moveTo(0, y);
      for (let x = 0; x <= 512; x += 32) g.lineTo(x, y + Math.sin(x * 0.02 + i + k) * 3);
      g.stroke();
    }
    // 継ぎ目
    const off = (i * 173) % 512;
    g.fillStyle = "rgba(0,0,0,0.5)";
    g.fillRect(off, i * 64, 3, 64);
  }
  const t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.wrapS = t.wrapT = THREE.RepeatWrapping;
  t.repeat.set(3, 3);
  return t;
}

/** 奥の幕(ひだを付けたビロード) */
function curtain(width: number, height: number): THREE.Mesh {
  const geo = new THREE.PlaneGeometry(width, height, 160, 1);
  const pos = geo.attributes.position;
  for (let i = 0; i < pos.count; i++) pos.setZ(i, Math.sin(pos.getX(i) * 4.2) * 0.12);
  geo.computeVertexNormals();
  return new THREE.Mesh(geo, new THREE.MeshLambertMaterial({ color: 0x5a0f1e })); // 画面の広い面は軽い材質にする
}

/** 大理石ふうの台座(回転体) */
function pedestal(marble: THREE.Material, trim: THREE.Material): THREE.Group {
  const g = new THREE.Group();
  const prof: [number, number][] = [[0, 0], [0.72, 0], [0.72, 0.1], [0.62, 0.16], [0.52, 0.2], [0.48, 0.3], [0.48, 0.74], [0.56, 0.8], [0.66, 0.84], [0.66, 0.92], [0, 0.92]];
  const body = new THREE.Mesh(new THREE.LatheGeometry(prof.map(([r, y]) => new THREE.Vector2(r, y)), 32), marble);
  body.castShadow = body.receiveShadow = true;
  g.add(body);
  for (const y of [0.22, 0.78]) {
    const ring = new THREE.Mesh(new THREE.TorusGeometry(0.5, 0.025, 8, 40), trim);
    ring.rotation.x = Math.PI / 2;
    ring.position.y = y;
    g.add(ring);
  }
  return g;
}

/** 照明の中を漂う塵(画質「高」のみ) */
function dust(): THREE.Points {
  const n = 160;
  const arr = new Float32Array(n * 3);
  for (let i = 0; i < n; i++) {
    arr[i * 3] = (Math.random() - 0.5) * 8;
    arr[i * 3 + 1] = Math.random() * 5;
    arr[i * 3 + 2] = (Math.random() - 0.5) * 4;
  }
  const geo = new THREE.BufferGeometry();
  geo.setAttribute("position", new THREE.BufferAttribute(arr, 3));
  return new THREE.Points(geo, new THREE.PointsMaterial({ color: 0xffe6b0, size: 0.03, transparent: true, opacity: 0.5, depthWrite: false }));
}

export function createStage(container: HTMLElement): Stage | null {
  let renderer: THREE.WebGLRenderer;
  try {
    renderer = new THREE.WebGLRenderer({ antialias: true });
  } catch {
    return null; // WebGL が使えない
  }
  renderer.domElement.className = "stage-canvas";
  // GPU がなくソフトウェアで描いている環境(SwiftShader など)では、画質の設定に関係なく
  // 軽い描き方(影・透過・塵なし、解像度半分)にして、画面の操作が遅れないようにする
  const gl = renderer.getContext();
  const info = gl.getExtension("WEBGL_debug_renderer_info");
  const gpuName = String(info ? gl.getParameter(info.UNMASKED_RENDERER_WEBGL) : gl.getParameter(gl.RENDERER));
  const software = /swiftshader|llvmpipe|software|basic render/i.test(gpuName);
  renderer.toneMapping = THREE.ACESFilmicToneMapping;
  renderer.toneMappingExposure = 1.05;
  renderer.shadowMap.type = THREE.PCFShadowMap;
  container.prepend(renderer.domElement);

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x0e0a14);
  scene.fog = new THREE.Fog(0x0e0a14, 10, 20);
  // 金属の映り込み用の環境(起動時に一度だけ作り、金属の材質にだけ付ける)
  const pmrem = new THREE.PMREMGenerator(renderer);
  setMetalEnv(pmrem.fromScene(new RoomEnvironment(), 0.04).texture);
  pmrem.dispose();

  const camera = new THREE.PerspectiveCamera(40, 1, 0.1, 50);
  camera.position.set(0, 3.4, 8);
  camera.lookAt(0, 0.9, -0.4);

  scene.add(new THREE.HemisphereLight(0x9c88b8, 0x1a1020, 0.95));
  const spot = new THREE.SpotLight(0xffe2b0, 90, 22, Math.PI / 4.2, 0.55, 1.4);
  spot.position.set(0, 8, 4);
  spot.target.position.set(0, 0.8, -0.6);
  spot.castShadow = true;
  spot.shadow.mapSize.set(1024, 1024);
  spot.shadow.bias = -0.0005;
  scene.add(spot, spot.target);

  // 床・幕・ひな壇
  const floor = new THREE.Mesh(new THREE.CircleGeometry(11, 48), new THREE.MeshLambertMaterial({ map: woodTexture() }));
  floor.rotation.x = -Math.PI / 2;
  floor.receiveShadow = true;
  scene.add(floor);
  const drape = curtain(16, 7);
  drape.position.set(0, 3.5, -4.4);
  scene.add(drape);
  const trim = new THREE.MeshStandardMaterial({ color: 0xc99a3e, metalness: 1, roughness: 0.3 });
  const valance = new THREE.Mesh(new THREE.BoxGeometry(16, 0.25, 0.2), trim);
  valance.position.set(0, 5.3, -4.2);
  scene.add(valance);
  const riserMat = new THREE.MeshLambertMaterial({ color: 0x2a1a22 });
  const riser = new THREE.Mesh(new THREE.BoxGeometry(12, RISER_Y, 1.6), riserMat);
  riser.position.set(0, RISER_Y / 2, RISER_Z);
  riser.receiveShadow = true;
  scene.add(riser);
  const riserEdge = new THREE.Mesh(new THREE.BoxGeometry(12, 0.04, 0.04), trim);
  riserEdge.position.set(0, RISER_Y, RISER_Z + 0.8);
  scene.add(riserEdge);

  const marble = new THREE.MeshStandardMaterial({ color: 0xb9ad9c, roughness: 0.35, metalness: 0 });
  const pedestals: THREE.Group[] = [-2.2, 0, 2.2].map((x) => {
    const g = new THREE.Group();
    g.add(pedestal(marble, trim));
    g.position.x = x;
    scene.add(g);
    return g;
  });
  applyMetalEnv(scene);

  const motes = dust();
  scene.add(motes);

  let quality: Quality = software ? "low" : getQuality();
  let items: (THREE.Object3D | null)[] = [null, null, null];
  let targets: { y: number; glow: boolean }[] = items.map(() => ({ y: 1.55, glow: false }));
  const avatars = new Map<string, Avatar>();

  const applyQuality = (wanted: Quality) => {
    const q: Quality = software ? "low" : wanted;
    quality = q;
    renderer.setPixelRatio(software ? 0.5 : q === "high" ? Math.min(window.devicePixelRatio, 2) : 1);
    renderer.shadowMap.enabled = q === "high";
    motes.visible = q === "high";
    // 影の有無で材質の作り直しが要る
    scene.traverse((o) => {
      const m = (o as THREE.Mesh).material as THREE.Material | THREE.Material[] | undefined;
      if (m) (Array.isArray(m) ? m : [m]).forEach((x) => (x.needsUpdate = true));
    });
  };
  applyQuality(quality);

  const resize = () => {
    const w = container.clientWidth || 1;
    const h = container.clientHeight || 1;
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    // 縦長の画面では引いて、両端の人が切れないようにする
    camera.fov = camera.aspect < 1.4 ? 40 * (1.4 / camera.aspect) ** 0.6 : 40;
    camera.updateProjectionMatrix();
  };
  new ResizeObserver(resize).observe(container);
  resize();

  const clock = new THREE.Clock();
  renderer.setAnimationLoop(() => {
    const dt = Math.min(clock.getDelta(), 0.1);
    const t = clock.elapsedTime;
    items.forEach((it, i) => {
      if (!it) return;
      it.rotation.y = Math.sin(t * 0.6 + i * 1.7) * 0.6; // 正面を見せつつゆっくり振る
      it.position.y += (targets[i].y - it.position.y) * 0.08;
      it.scale.setScalar(targets[i].glow ? 1.12 + Math.sin(t * 4) * 0.03 : 1);
      for (const f of it.userData.flames as THREE.Object3D[]) {
        f.scale.set(1 + Math.sin(t * 17 + f.position.x * 9) * 0.08, 1 + Math.sin(t * 11 + f.position.x * 5) * 0.15, 1);
      }
    });
    if (motes.visible) motes.rotation.y = t * 0.03;
    for (const a of avatars.values()) a.update(dt, t);
    renderer.render(scene, camera);
  });

  const clear = () => {
    items.forEach((it, i) => it && pedestals[i].remove(it));
    items = [null, null, null];
    targets = items.map(() => ({ y: 1.55, glow: false }));
  };

  /** 品の数に応じた台座の位置(大競りの1品は真ん中の台に置く) */
  const slot = (i: number, n: number) => (n === 1 ? 1 : i);

  const place = (i: number, it: THREE.Object3D, y: number) => {
    it.position.y = y;
    pedestals[i].add(it);
    items[i] = it;
  };

  return {
    showLots(lots) {
      clear();
      lots.forEach((k, i) => place(slot(i, lots.length), k ? makeItem(k, quality) : makeVeiled(), 3.2)); // 上から降りてくる
      targets = items.map(() => ({ y: 1.55, glow: false }));
    },
    showReveal(lots, sold) {
      // 覆いの品(や、途中から開いた画面で並んでいない品)を中身に置き換える
      lots.forEach((k, i) => {
        const at = slot(i, lots.length);
        if (items[at]?.userData.kind === k) return;
        const old = items[at];
        if (old) pedestals[at].remove(old);
        place(at, makeItem(k, quality), old?.position.y ?? 1.55);
      });
      targets = items.map(() => ({ y: 1.55, glow: false }));
      sold.forEach((s, i) => (targets[slot(i, lots.length)] = { y: s ? 1.9 : 1.2, glow: s }));
    },
    clear,
    setPeople(people) {
      const keep = new Set(people.map((p) => p.id));
      for (const [id, a] of avatars) {
        if (!keep.has(id)) {
          a.dispose();
          avatars.delete(id);
        }
      }
      people.forEach((p, i) => {
        let a = avatars.get(p.id);
        if (a && (a.person.seat !== p.seat || a.person.name !== p.name || a.person.isMe !== p.isMe)) {
          a.dispose();
          avatars.delete(p.id);
          a = undefined;
        }
        if (!a) {
          a = new Avatar({ ...p });
          avatars.set(p.id, a);
          scene.add(a.root);
        }
        a.setConnected(p.connected);
        a.root.position.set(SLOT_X[i % SLOT_X.length], RISER_Y, RISER_Z + 0.1);
        // 少し内側(舞台の中央)を向く
        a.root.rotation.y = -a.root.position.x * 0.06;
      });
    },
    setMoods(moods) {
      for (const [id, a] of avatars) a.setMood(a.person.connected ? (moods[id] ?? "idle") : "away");
    },
    setQuality: applyQuality,
  };
}
