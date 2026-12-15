// 3Dの舞台(Three.js)。見せるだけで、操作はすべて DOM の UI 側に置く(自動プレイで押せるように)。
// WebGL が使えない環境では null を返し、画面は 2D の UI だけで遊べる。
import * as THREE from "three";
import type { ItemKind } from "../../shared/src/protocol";
import { getQuality, type Quality } from "./prefs";

export interface Stage {
  /** 台座に今回の出品物を並べる。null は覆いの品(布をかぶせた形で見せる) */
  showLots(lots: (ItemKind | null)[]): void;
  /** 公開: 覆いの品は中身に替わり、落札された品は持ち上がって光り、流れた品は沈む */
  showReveal(lots: ItemKind[], sold: boolean[]): void;
  /** 台座を空にする(待合室・結末) */
  clear(): void;
  setQuality(q: Quality): void;
}

const ITEM_COLOR: Record<ItemKind, number> = {
  watch: 0xd8b04a,
  mask: 0x3aa58c,
  candle: 0xc9ccd6,
  jewelbox: 0xb0303d,
  portrait: 0x8a5a2b,
  perfume: 0xd77fb8,
};

/** 品ごとのローポリの仮モデル(あとで glTF の素材に差し替える) */
function makeItem(kind: ItemKind): THREE.Object3D {
  const mat = new THREE.MeshStandardMaterial({ color: ITEM_COLOR[kind], roughness: 0.45, metalness: kind === "watch" || kind === "candle" ? 0.8 : 0.1, flatShading: true });
  const g = new THREE.Group();
  switch (kind) {
    case "watch": {
      const face = new THREE.Mesh(new THREE.CylinderGeometry(0.42, 0.42, 0.12, 12), mat);
      face.rotation.x = Math.PI / 2;
      const ring = new THREE.Mesh(new THREE.TorusGeometry(0.1, 0.03, 6, 10), mat);
      ring.position.y = 0.5;
      g.add(face, ring);
      break;
    }
    case "mask": {
      const m = new THREE.Mesh(new THREE.SphereGeometry(0.45, 8, 6, 0, Math.PI), mat);
      m.scale.set(1.2, 0.7, 0.5);
      const plume = new THREE.Mesh(new THREE.ConeGeometry(0.12, 0.7, 5), mat);
      plume.position.set(0.45, 0.45, 0);
      plume.rotation.z = -0.5;
      g.add(m, plume);
      break;
    }
    case "candle": {
      const base = new THREE.Mesh(new THREE.CylinderGeometry(0.3, 0.38, 0.1, 8), mat);
      base.position.y = -0.4;
      const stem = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.08, 0.8, 6), mat);
      const flame = new THREE.Mesh(new THREE.ConeGeometry(0.07, 0.2, 5), new THREE.MeshBasicMaterial({ color: 0xffc860 }));
      flame.position.y = 0.52;
      g.add(base, stem, flame);
      break;
    }
    case "jewelbox": {
      const box = new THREE.Mesh(new THREE.BoxGeometry(0.8, 0.45, 0.55), mat);
      const gem = new THREE.Mesh(new THREE.OctahedronGeometry(0.12), new THREE.MeshStandardMaterial({ color: 0x7fd3ff, flatShading: true }));
      gem.position.y = 0.32;
      g.add(box, gem);
      break;
    }
    case "portrait": {
      const frame = new THREE.Mesh(new THREE.BoxGeometry(0.75, 0.95, 0.08), mat);
      const canvas = new THREE.Mesh(new THREE.PlaneGeometry(0.58, 0.78), new THREE.MeshStandardMaterial({ color: 0x2c3e50 }));
      canvas.position.z = 0.045;
      g.add(frame, canvas);
      break;
    }
    case "perfume": {
      const bottle = new THREE.Mesh(new THREE.IcosahedronGeometry(0.32, 0), mat);
      const neck = new THREE.Mesh(new THREE.CylinderGeometry(0.06, 0.08, 0.25, 6), mat);
      neck.position.y = 0.38;
      g.add(bottle, neck);
      break;
    }
  }
  g.traverse((o) => ((o as THREE.Mesh).castShadow = true));
  g.userData.kind = kind;
  return g;
}

/** 覆いの品: 布をかぶせた形(中身はわからない) */
function makeVeiled(): THREE.Object3D {
  const cloth = new THREE.Mesh(new THREE.ConeGeometry(0.55, 1.0, 7), new THREE.MeshStandardMaterial({ color: 0x4b1d5e, roughness: 0.8, flatShading: true }));
  const knot = new THREE.Mesh(new THREE.SphereGeometry(0.1, 6, 4), new THREE.MeshStandardMaterial({ color: 0xd8b04a, metalness: 0.7, flatShading: true }));
  knot.position.y = 0.52;
  const g = new THREE.Group();
  g.add(cloth, knot);
  g.traverse((o) => ((o as THREE.Mesh).castShadow = true));
  return g;
}

export function createStage(container: HTMLElement): Stage | null {
  let renderer: THREE.WebGLRenderer;
  try {
    renderer = new THREE.WebGLRenderer({ antialias: true });
  } catch {
    return null; // WebGL が使えない
  }
  renderer.domElement.className = "stage-canvas";
  container.prepend(renderer.domElement);

  const scene = new THREE.Scene();
  scene.background = new THREE.Color(0x120d18);
  scene.fog = new THREE.Fog(0x120d18, 8, 18);
  const camera = new THREE.PerspectiveCamera(40, 1, 0.1, 50);
  camera.position.set(0, 3.2, 7.5);
  camera.lookAt(0, 0.6, 0);

  scene.add(new THREE.HemisphereLight(0x8c7aa8, 0x1a1020, 0.6));
  const spot = new THREE.SpotLight(0xffe2b0, 60, 20, Math.PI / 5, 0.5);
  spot.position.set(0, 7, 3);
  spot.castShadow = true;
  scene.add(spot);

  const floor = new THREE.Mesh(new THREE.CircleGeometry(9, 24), new THREE.MeshStandardMaterial({ color: 0x3b1f2b, roughness: 0.9 }));
  floor.rotation.x = -Math.PI / 2;
  floor.receiveShadow = true;
  scene.add(floor);

  const pedestals: THREE.Group[] = [-2.2, 0, 2.2].map((x) => {
    const g = new THREE.Group();
    const p = new THREE.Mesh(new THREE.CylinderGeometry(0.6, 0.7, 0.9, 10), new THREE.MeshStandardMaterial({ color: 0x4a3a2a, flatShading: true }));
    p.position.y = 0.45;
    p.receiveShadow = p.castShadow = true;
    g.add(p);
    g.position.x = x;
    scene.add(g);
    return g;
  });
  let items: (THREE.Object3D | null)[] = [null, null, null];
  let targets: { y: number; glow: boolean }[] = items.map(() => ({ y: 1.5, glow: false }));

  const applyQuality = (q: Quality) => {
    renderer.setPixelRatio(q === "high" ? Math.min(window.devicePixelRatio, 2) : 1);
    renderer.shadowMap.enabled = q === "high";
  };
  applyQuality(getQuality());

  const resize = () => {
    const w = container.clientWidth || 1;
    const h = container.clientHeight || 1;
    renderer.setSize(w, h, false);
    camera.aspect = w / h;
    camera.updateProjectionMatrix();
  };
  new ResizeObserver(resize).observe(container);
  resize();

  const clock = new THREE.Clock();
  renderer.setAnimationLoop(() => {
    const t = clock.getElapsedTime();
    items.forEach((it, i) => {
      if (!it) return;
      it.rotation.y = t * 0.8 + i;
      it.position.y += (targets[i].y - it.position.y) * 0.08;
      it.scale.setScalar(targets[i].glow ? 1.15 + Math.sin(t * 4) * 0.04 : 1);
    });
    renderer.render(scene, camera);
  });

  const clear = () => {
    items.forEach((it, i) => it && pedestals[i].remove(it));
    items = [null, null, null];
  };

  return {
    showLots(lots) {
      clear();
      items = lots.map((k, i) => {
        const it = k ? makeItem(k) : makeVeiled();
        it.position.y = 3; // 上から降りてくる
        pedestals[i].add(it);
        return it;
      });
      targets = lots.map(() => ({ y: 1.5, glow: false }));
    },
    showReveal(lots, sold) {
      // 覆いの品(や、途中から開いた画面で並んでいない品)を中身に置き換える
      lots.forEach((k, i) => {
        if (items[i]?.userData.kind === k) return;
        const old = items[i];
        if (old) pedestals[i].remove(old);
        const it = makeItem(k);
        it.position.y = old?.position.y ?? 1.5;
        pedestals[i].add(it);
        items[i] = it;
      });
      targets = sold.map((s) => ({ y: s ? 1.9 : 0.7, glow: s }));
    },
    clear,
    setQuality: applyQuality,
  };
}
