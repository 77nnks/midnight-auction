// プレイヤーの3Dアバター。位置は動かさず(常時同期はしない)、部屋の状態に合わせて
// 「封をした」「落札した」などを身ぶりと頭上の印で見せるだけ。
// モデルは Kenney「Mini Characters」(CC0)。出典は docs/CREDITS.md。
import * as THREE from "three";
import { GLTFLoader, type GLTF } from "three/examples/jsm/loaders/GLTFLoader.js";
import { MeshoptDecoder } from "three/examples/jsm/libs/meshopt_decoder.module.js";
import { clone as cloneSkinned } from "three/examples/jsm/utils/SkeletonUtils.js";

/** 席の順に使うモデル(部屋に入った順で決まるので、全員の画面で同じ人に同じ見た目が付く) */
const PLAYER_MODELS = ["mini_male_d", "mini_female_d", "mini_male_a", "mini_female_b"];
const BANTO_MODEL = "mini_male_b";
/** 名札の色(席の順) */
export const SEAT_COLORS = ["#e8c062", "#7fc8ff", "#9be08a", "#f08cc0"];

export type Mood = "idle" | "sealed" | "won" | "lost" | "champion" | "away";

export interface Person {
  id: string;
  name: string;
  seat: number; // 0〜3。番頭は -1
  connected: boolean;
  isMe: boolean;
}

const loader = new GLTFLoader();
loader.setMeshoptDecoder(MeshoptDecoder);
const cache = new Map<string, Promise<GLTF>>();
function loadModel(name: string): Promise<GLTF> {
  let p = cache.get(name);
  if (!p) {
    p = loader.loadAsync(`${import.meta.env.BASE_URL}models/characters/${name}.glb`);
    cache.set(name, p);
  }
  return p;
}

/** 名札(名前は利用者の入力なので、HTML ではなく canvas に文字として描く) */
function nameTag(name: string, color: string, isMe: boolean): THREE.Sprite {
  const c = document.createElement("canvas");
  c.width = 256;
  c.height = 64;
  const g = c.getContext("2d")!;
  g.font = "bold 30px sans-serif";
  const text = name.length > 10 ? `${name.slice(0, 10)}…` : name;
  const w = Math.min(248, g.measureText(text).width + 28);
  g.fillStyle = "rgba(18,12,24,0.78)";
  g.beginPath();
  g.roundRect((256 - w) / 2, 8, w, 48, 14);
  g.fill();
  g.strokeStyle = color;
  g.lineWidth = isMe ? 5 : 2;
  g.stroke();
  g.fillStyle = color;
  g.textAlign = "center";
  g.textBaseline = "middle";
  g.fillText(text, 128, 33);
  const tex = new THREE.CanvasTexture(c);
  tex.colorSpace = THREE.SRGBColorSpace;
  const s = new THREE.Sprite(new THREE.SpriteMaterial({ map: tex, depthTest: false, transparent: true }));
  s.scale.set(1.2, 0.3, 1);
  s.renderOrder = 10;
  return s;
}

/** 封をした入札書(封蝋つきの封筒)。頭上に浮かべる */
function envelope(): THREE.Object3D {
  const g = new THREE.Group();
  const paper = new THREE.Mesh(new THREE.BoxGeometry(0.4, 0.26, 0.02), new THREE.MeshStandardMaterial({ color: 0xd9c08a, roughness: 0.85 }));
  // ふた(三角)は濃い色で描き、封筒だとわかるようにする
  const flapGeo = new THREE.BufferGeometry().setFromPoints([new THREE.Vector3(-0.2, 0.13, 0.012), new THREE.Vector3(0, -0.04, 0.012), new THREE.Vector3(0.2, 0.13, 0.012)]);
  flapGeo.computeVertexNormals();
  const flap = new THREE.Mesh(flapGeo, new THREE.MeshStandardMaterial({ color: 0xa8864a, roughness: 0.85, side: THREE.DoubleSide }));
  const sealMat = new THREE.MeshStandardMaterial({ color: 0x7a0f2a, roughness: 0.35, metalness: 0.2 });
  const seal = new THREE.Mesh(new THREE.CylinderGeometry(0.05, 0.055, 0.025, 7), sealMat);
  seal.rotation.x = Math.PI / 2;
  seal.position.set(0, -0.03, 0.025);
  const stamp = new THREE.Mesh(new THREE.TorusGeometry(0.03, 0.007, 6, 16), new THREE.MeshStandardMaterial({ color: 0xd9a944, metalness: 1, roughness: 0.3 }));
  stamp.position.set(0, -0.03, 0.04);
  g.add(paper, flap, seal, stamp);
  g.rotation.z = 0.18;
  return g;
}

/** 落札した人の頭上の金の星 */
function star(): THREE.Object3D {
  const s = new THREE.Shape();
  for (let i = 0; i < 10; i++) {
    const r = i % 2 ? 0.07 : 0.17;
    const a = (i / 10) * Math.PI * 2 + Math.PI / 2;
    if (i === 0) s.moveTo(Math.cos(a) * r, Math.sin(a) * r);
    else s.lineTo(Math.cos(a) * r, Math.sin(a) * r);
  }
  const m = new THREE.Mesh(
    new THREE.ExtrudeGeometry(s, { depth: 0.04, bevelEnabled: true, bevelSize: 0.015, bevelThickness: 0.015, bevelSegments: 1 }),
    new THREE.MeshStandardMaterial({ color: 0xffd25e, metalness: 0.8, roughness: 0.25, emissive: 0x6b4a00 }),
  );
  m.position.z = -0.02;
  const g = new THREE.Group();
  g.add(m);
  return g;
}

/** 1人分のアバター。モデルの読み込み前は台座と名札だけを出す */
export class Avatar {
  readonly root = new THREE.Group();
  private mixer: THREE.AnimationMixer | null = null;
  private clips: THREE.AnimationClip[] = [];
  private current: THREE.AnimationAction | null = null;
  private body: THREE.Object3D | null = null;
  private tag: THREE.Sprite;
  private sealMark = envelope();
  private starMark = star();
  private ring: THREE.Mesh;
  private mood: Mood = "idle";
  private disposed = false;

  constructor(readonly person: Person) {
    const color = person.seat >= 0 ? SEAT_COLORS[person.seat % SEAT_COLORS.length] : "#c9b89a";
    this.ring = new THREE.Mesh(new THREE.RingGeometry(0.34, 0.44, 32), new THREE.MeshBasicMaterial({ color: new THREE.Color(color), transparent: true, opacity: person.isMe ? 0.9 : 0.35 }));
    this.ring.rotation.x = -Math.PI / 2;
    this.ring.position.y = 0.01;
    this.tag = nameTag(person.seat >= 0 ? person.name : "番頭", color, person.isMe);
    this.tag.position.y = 1.55;
    this.sealMark.position.y = 1.95;
    this.starMark.position.y = 1.95;
    this.sealMark.visible = this.starMark.visible = false;
    this.root.add(this.ring, this.tag, this.sealMark, this.starMark);
    const model = person.seat >= 0 ? PLAYER_MODELS[person.seat % PLAYER_MODELS.length] : BANTO_MODEL;
    loadModel(model)
      .then((gltf) => {
        if (this.disposed) return;
        const body = cloneSkinned(gltf.scene);
        body.scale.setScalar(1.75);
        body.traverse((o) => {
          if ((o as THREE.Mesh).isMesh) o.castShadow = true;
        });
        this.body = body;
        this.root.add(body);
        this.mixer = new THREE.AnimationMixer(body);
        this.clips = gltf.animations;
        this.mixer.addEventListener("finished", () => this.playLoop());
        this.applyMood(true);
      })
      .catch(() => {
        // 読み込めなくても名札と印だけで状態はわかるので、遊びは続けられる
      });
  }

  setConnected(connected: boolean) {
    this.person.connected = connected;
    this.tag.material.opacity = connected ? 1 : 0.4;
  }

  setMood(m: Mood) {
    if (m === this.mood) return;
    this.mood = m;
    this.applyMood(false);
  }

  private play(name: string, once: boolean, fade = 0.25) {
    if (!this.mixer) return;
    const clip = THREE.AnimationClip.findByName(this.clips, name);
    if (!clip) return;
    const action = this.mixer.clipAction(clip);
    action.reset();
    action.setLoop(once ? THREE.LoopOnce : THREE.LoopRepeat, Infinity);
    action.clampWhenFinished = once;
    if (this.current && this.current !== action) action.crossFadeFrom(this.current, fade, false);
    action.play();
    this.current = action;
  }

  /** 1回きりの身ぶりが終わったあとの、続けて流す動き */
  private playLoop() {
    const loop: Record<Mood, string> = { idle: "idle", sealed: "idle", won: "idle", lost: "idle", champion: "jump", away: "sit" };
    this.play(loop[this.mood], false, 0.3);
  }

  private applyMood(initial: boolean) {
    this.sealMark.visible = this.mood === "sealed";
    this.starMark.visible = this.mood === "won" || this.mood === "champion";
    if (!this.mixer) return;
    const once: Partial<Record<Mood, string>> = { sealed: "interact-right", won: "emote-yes", lost: "emote-no" };
    const gesture = once[this.mood];
    if (gesture && !initial) this.play(gesture, true);
    else this.playLoop();
  }

  update(dt: number, t: number) {
    this.mixer?.update(dt);
    const bob = Math.sin(t * 2.4 + this.person.seat) * 0.05;
    this.sealMark.position.y = 1.95 + bob;
    this.sealMark.rotation.y = Math.sin(t * 1.3) * 0.4;
    this.starMark.position.y = 1.95 + bob;
    this.starMark.rotation.y = Math.sin(t * 1.8) * 0.7; // 正面を向いたまま揺らす(真横で細く見えないように)
    if (this.body && this.mood === "away") this.body.rotation.y = 0;
  }

  dispose() {
    this.disposed = true;
    this.root.removeFromParent();
  }
}
