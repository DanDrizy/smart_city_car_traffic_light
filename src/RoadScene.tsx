import { useEffect, useRef, useState, useCallback } from "react";
import * as THREE from "three";
import { GLTFLoader } from "three/examples/jsm/loaders/GLTFLoader.js";
import { OrbitControls } from "three/examples/jsm/controls/OrbitControls.js";
import "./RoadScene.css";

// ─── Types ────────────────────────────────────────────────────────────────────
type EnvKey = "day" | "night" | "dusk" | "overcast";
type ViewKey = "perspective" | "top" | "front" | "side" | "isometric";
type ToolKey = "orbit" | "pan" | "fit" | "wire";
type CctvCameraKey =
  | "road_1_camera"
  | "road_2_camera"
  | "road_3_camera"
  | "road_4_camera";

interface CarInstance {
  model: THREE.Object3D | null;
  posX: number;
  posZ: number;
  desiredSpeed: number;
  currentSpeed: number;
  laneZ: number;
  laneX: number;
  halfLen: number;
  halfLenZ: number;
  modelIndex: number;
  direction: 1 | -1 | "down" | "up";
}

interface SceneRefs {
  camera: THREE.OrthographicCamera;
  controls: OrbitControls;
  scene: THREE.Scene;
  renderer: THREE.WebGLRenderer;
  keyLight: THREE.DirectionalLight;
  ambientLight: THREE.AmbientLight;
  cctvCameras: Partial<Record<CctvCameraKey, THREE.PerspectiveCamera>>;
  models: THREE.Object3D[];
  frustumSize: number;
  roadMinX: number;
  roadMaxX: number;
  roadMinX2: number;
  roadMaxX2: number;
  roadMinZ: number;
  roadMaxZ: number;
  roadMinZ2: number;
  roadMaxZ2: number;
  roadY: number;
  routeOriginX: number;
  routeOriginZ: number;
  routeScale: number;
  stopLineRightToLeft: number;
  stopLineLeftToRight: number;
  stopLineTopToBottom: number;
  stopLineBottomToTop: number;
  intersectionCenterX: number;
  intersectionCenterZ: number;
  intersectionRadius: number;
  cars: CarInstance[];
  playing: boolean;
  timelineProgress: number;
  duration: number;
  elapsed: number;
  lastTimestamp: number;
  redMesh: THREE.Object3D | null;
  greenMesh: THREE.Object3D | null;
  yellowMesh: THREE.Object3D | null;
  trafficPhase: "horizontal" | "vertical" | "all_red" | "yellow_to_red";
  nextPhase: "horizontal" | "vertical";
  phaseTimer: number;
  currentPhaseDuration: number;
  redMesh2: THREE.Object3D | null;
  greenMesh2: THREE.Object3D | null;
  yellowMesh2: THREE.Object3D | null;
  redMesh3: THREE.Object3D | null;
  greenMesh3: THREE.Object3D | null;
  yellowMesh3: THREE.Object3D | null;
  redMesh4: THREE.Object3D | null;
  greenMesh4: THREE.Object3D | null;
  yellowMesh4: THREE.Object3D | null;
}

type TrafficLampColor = "red" | "yellow" | "green";

// ─── Traffic light configuration ──────────────────────────────────────────────
const OFF_LAMP_COLOR = new THREE.Color("#050505");
const LAMP_COLORS: Record<TrafficLampColor, THREE.Color> = {
  red: new THREE.Color("#ff1f1f"),
  yellow: new THREE.Color("#ffc400"),
  green: new THREE.Color("#20ff46"),
};

const MIN_GREEN_DURATION = 6;
const MAX_GREEN_DURATION = 20;
const BASE_GREEN_DURATION = 10;
const ALL_RED_DURATION = 5;
const YELLOW_DURATION = 3;

const EXPORTED_ROUTE_SCALE = 1 / 5;
const STREET_ROAD_HORIZONTAL_MIN_Z = -3.6;
const STREET_ROAD_HORIZONTAL_MAX_Z = 3.9;
const STREET_ROAD_VERTICAL_MIN_X = 7.0;
const STREET_ROAD_VERTICAL_MAX_X = 14.5;
const STREET_ROAD_VERTICAL_LANE_OFFSET = 0.85;
const STREET_ROAD_HORIZONTAL_LANE_OFFSET = - 1.25;
const STREET_ROAD_STOP_GAP = 1.2;

// ─── Yellow-light braking constants ──────────────────────────────────────────
// Cars start braking for yellow when they are this many units away from the stop line
const YELLOW_BRAKE_DIST = 30;
// Yellow speed factor: cars slow to this fraction of desired speed when far from stop
const YELLOW_SLOW_FACTOR = 0.45;

// ─── Env / presets ────────────────────────────────────────────────────────────
const ENV_CONFIG: Record<EnvKey, { bg: string; key: number; ambient: number }> =
  {
    day: { bg: "#87CEEB", key: 1.2, ambient: 0.6 },
    night: { bg: "#141824", key: 0.2, ambient: 0.15 },
    dusk: { bg: "#ff7043", key: 0.8, ambient: 0.4 },
    overcast: { bg: "#78909c", key: 0.5, ambient: 0.8 },
  };

const VIEW_PRESETS: Record<
  string,
  { pos: [number, number, number]; target: [number, number, number] }
> = {
  perspective: { pos: [-15, 18, 28], target: [0, 2, 0] },
  top: { pos: [0, 80, 0], target: [0, 0, 0] },
  front: { pos: [0, 10, 80], target: [0, 2, 0] },
  side: { pos: [80, 10, 0], target: [0, 2, 0] },
  isometric: { pos: [60, 60, 60], target: [0, 0, 0] },
  top_snap: { pos: [0, 80, 0], target: [0, 0, 0] },
  bottom_snap: { pos: [0, -80, 0], target: [0, 0, 0] },
  front_snap: { pos: [0, 0, 80], target: [0, 0, 0] },
  back_snap: { pos: [0, 0, -80], target: [0, 0, 0] },
  left_snap: { pos: [-80, 0, 0], target: [0, 0, 0] },
  right_snap: { pos: [80, 0, 0], target: [0, 0, 0] },
};

const CCTV_CAMERA_KEYS: CctvCameraKey[] = [
  "road_1_camera",
  "road_2_camera",
  "road_3_camera",
  "road_4_camera",
];

// ─── Car configs — expanded to 30 cars ────────────────────────────────────────
const CAR_CONFIGS: {
  laneZ: number;
  laneX: number;
  desiredSpeed: number;
  startFraction: number;
  modelIndex: number;
  direction: 1 | -1 | "down" | "up";
}[] = [
  // ── Horizontal direction 1 (left → right), laneZ = 5
  {
    laneZ: 5,
    laneX: 0,
    desiredSpeed: 22,
    startFraction: 0.05,
    modelIndex: 0,
    direction: 1,
  },
  {
    laneZ: 5,
    laneX: 0,
    desiredSpeed: 28,
    startFraction: 0.22,
    modelIndex: 0,
    direction: 1,
  },
  {
    laneZ: 5,
    laneX: 0,
    desiredSpeed: 25,
    startFraction: 0.4,
    modelIndex: 0,
    direction: 1,
  },
  {
    laneZ: 5,
    laneX: 0,
    desiredSpeed: 30,
    startFraction: 0.57,
    modelIndex: 0,
    direction: 1,
  },
  {
    laneZ: 5,
    laneX: 0,
    desiredSpeed: 20,
    startFraction: 0.74,
    modelIndex: 0,
    direction: 1,
  },
  {
    laneZ: 5,
    laneX: 0,
    desiredSpeed: 27,
    startFraction: 0.9,
    modelIndex: 0,
    direction: 1,
  },
  // ── Horizontal direction 1, laneZ = 4
  {
    laneZ: 4,
    laneX: 0,
    desiredSpeed: 23,
    startFraction: 0.12,
    modelIndex: 0,
    direction: 1,
  },
  {
    laneZ: 4,
    laneX: 0,
    desiredSpeed: 26,
    startFraction: 0.45,
    modelIndex: 0,
    direction: 1,
  },
  {
    laneZ: 4,
    laneX: 0,
    desiredSpeed: 21,
    startFraction: 0.78,
    modelIndex: 0,
    direction: 1,
  },
  // ── Horizontal direction -1 (right → left), laneZ = -2
  {
    laneZ: -2,
    laneX: 0,
    desiredSpeed: 26,
    startFraction: 0.05,
    modelIndex: 1,
    direction: -1,
  },
  {
    laneZ: -2,
    laneX: 0,
    desiredSpeed: 20,
    startFraction: 0.22,
    modelIndex: 1,
    direction: -1,
  },
  {
    laneZ: -2,
    laneX: 0,
    desiredSpeed: 30,
    startFraction: 0.4,
    modelIndex: 1,
    direction: -1,
  },
  {
    laneZ: -2,
    laneX: 0,
    desiredSpeed: 24,
    startFraction: 0.57,
    modelIndex: 1,
    direction: -1,
  },
  {
    laneZ: -2,
    laneX: 0,
    desiredSpeed: 22,
    startFraction: 0.74,
    modelIndex: 1,
    direction: -1,
  },
  {
    laneZ: -2,
    laneX: 0,
    desiredSpeed: 28,
    startFraction: 0.9,
    modelIndex: 1,
    direction: -1,
  },
  // ── Horizontal direction -1, laneZ = 4
  {
    laneZ: 4,
    laneX: 0,
    desiredSpeed: 22,
    startFraction: 0.15,
    modelIndex: 1,
    direction: -1,
  },
  {
    laneZ: 4,
    laneX: 0,
    desiredSpeed: 28,
    startFraction: 0.5,
    modelIndex: 1,
    direction: -1,
  },
  {
    laneZ: 4,
    laneX: 0,
    desiredSpeed: 25,
    startFraction: 0.82,
    modelIndex: 1,
    direction: -1,
  },
  // ── Vertical direction "down" (top → bottom), laneX = 2
  {
    laneZ: 0,
    laneX: 2,
    desiredSpeed: 24,
    startFraction: 0.05,
    modelIndex: 0,
    direction: "down",
  },
  {
    laneZ: 0,
    laneX: 2,
    desiredSpeed: 28,
    startFraction: 0.25,
    modelIndex: 0,
    direction: "down",
  },
  {
    laneZ: 0,
    laneX: 2,
    desiredSpeed: 22,
    startFraction: 0.5,
    modelIndex: 0,
    direction: "down",
  },
  {
    laneZ: 0,
    laneX: 2,
    desiredSpeed: 26,
    startFraction: 0.72,
    modelIndex: 0,
    direction: "down",
  },
  {
    laneZ: 0,
    laneX: 2,
    desiredSpeed: 20,
    startFraction: 0.9,
    modelIndex: 0,
    direction: "down",
  },
  // ── Vertical direction "up" (bottom → top), laneX = -2
  {
    laneZ: 0,
    laneX: -2,
    desiredSpeed: 26,
    startFraction: 0.05,
    modelIndex: 1,
    direction: "up",
  },
  {
    laneZ: 0,
    laneX: -2,
    desiredSpeed: 20,
    startFraction: 0.25,
    modelIndex: 1,
    direction: "up",
  },
  {
    laneZ: 0,
    laneX: -2,
    desiredSpeed: 30,
    startFraction: 0.5,
    modelIndex: 1,
    direction: "up",
  },
  {
    laneZ: 0,
    laneX: -2,
    desiredSpeed: 23,
    startFraction: 0.68,
    modelIndex: 1,
    direction: "up",
  },
  {
    laneZ: 0,
    laneX: -2,
    desiredSpeed: 27,
    startFraction: 0.85,
    modelIndex: 1,
    direction: "up",
  },
  // ── Extra horizontal cars in outer lanes
  {
    laneZ: 6,
    laneX: 0,
    desiredSpeed: 24,
    startFraction: 0.33,
    modelIndex: 0,
    direction: 1,
  },
  {
    laneZ: -3,
    laneX: 0,
    desiredSpeed: 24,
    startFraction: 0.66,
    modelIndex: 1,
    direction: -1,
  },
];

// ─── Collision-avoidance constants ────────────────────────────────────────────
const SAFE_GAP = 5;
const DECEL_RATE = 0.3; // increased for snappier braking
const ACCEL_RATE = 0.07;
const HARD_STOP_GAP = 1.8; // slightly larger hard-stop buffer

// ─── Dynamic traffic light timing ─────────────────────────────────────────────
function dirInSet(
  dir: CarInstance["direction"],
  set: Array<CarInstance["direction"]>,
): boolean {
  return set.some((d) => d === dir);
}

function computePhaseDuration(
  cars: CarInstance[],
  directions: Array<CarInstance["direction"]>,
): number {
  const group = cars.filter((c) => dirInSet(c.direction, directions));
  const waiting = group.filter(
    (c) => c.currentSpeed < c.desiredSpeed * 0.3,
  ).length;
  const total = group.length || 1;
  const ratio = waiting / total;
  return Math.round(
    MIN_GREEN_DURATION + ratio * (MAX_GREEN_DURATION - MIN_GREEN_DURATION),
  );
}

// ─── Helpers ──────────────────────────────────────────────────────────────────
function animateCameraTo(
  camera: THREE.OrthographicCamera,
  controls: OrbitControls,
  pos: [number, number, number],
  target: [number, number, number],
  duration = 600,
) {
  const startPos = camera.position.clone();
  const startTarget = controls.target.clone();
  const endPos = new THREE.Vector3(...pos);
  const endTarget = new THREE.Vector3(...target);
  const start = performance.now();
  const tick = (now: number) => {
    const t = Math.min((now - start) / duration, 1);
    const ease = t < 0.5 ? 2 * t * t : -1 + (4 - 2 * t) * t;
    camera.position.lerpVectors(startPos, endPos, ease);
    controls.target.lerpVectors(startTarget, endTarget, ease);
    controls.update();
    if (t < 1) requestAnimationFrame(tick);
  };
  requestAnimationFrame(tick);
}

function fmtTime(sec: number) {
  const m = Math.floor(sec / 60);
  const s = Math.floor(sec % 60)
    .toString()
    .padStart(2, "0");
  return `${m}:${s}`;
}

function placeCarModel(car: CarInstance) {
  if (!car.model) return;
  if (car.direction === 1 || car.direction === -1) {
    car.model.position.x = car.posX;
    car.model.position.z = car.laneZ;
    car.model.rotation.y = car.direction === -1 ? Math.PI : 0;
  } else {
    car.model.position.x = car.laneX;
    car.model.position.z = car.posZ;
    car.model.rotation.y =
      car.direction === "down" ? -Math.PI / 2 : Math.PI / 2;
  }
}

// ── Replace this helper (add near setLampVisual) ───────────────────────────
function routeX(refs: SceneRefs, oldX: number) {
  return refs.routeOriginX + oldX * refs.routeScale;
}

function routeZ(refs: SceneRefs, oldZ: number) {
  return refs.routeOriginZ + oldZ * refs.routeScale;
}

function laneXFor(
  _refs: SceneRefs,
  cfg: { direction: CarInstance["direction"] },
) {
  const center =
    (STREET_ROAD_VERTICAL_MIN_X + STREET_ROAD_VERTICAL_MAX_X) / 2;
  if (cfg.direction === "down")
    return center + STREET_ROAD_VERTICAL_LANE_OFFSET;
  if (cfg.direction === "up") return center - STREET_ROAD_VERTICAL_LANE_OFFSET;
  return center;
}

function laneZFor(
  _refs: SceneRefs,
  cfg: { direction: CarInstance["direction"] },
) {
  const center =
    (STREET_ROAD_HORIZONTAL_MIN_Z + STREET_ROAD_HORIZONTAL_MAX_Z) / 2;
  if (cfg.direction === 1) return center + STREET_ROAD_HORIZONTAL_LANE_OFFSET;
  if (cfg.direction === -1) return center - STREET_ROAD_HORIZONTAL_LANE_OFFSET;
  return center;
}

function matchesLampColor(name: string, color: TrafficLampColor): boolean {
  const n = name.toLowerCase();
  return n.includes(color);
}

function setLampVisual(
  lamp: THREE.Object3D | null,
  color: TrafficLampColor,
  active: boolean,
) {
  if (!lamp) return;

  const lampColor = active ? LAMP_COLORS[color] : OFF_LAMP_COLOR;
  lamp.visible = active;
  lamp.traverse((child) => {
    if (!(child as THREE.Mesh).isMesh) return;

    const mesh = child as THREE.Mesh;
    const materials = Array.isArray(mesh.material)
      ? mesh.material
      : [mesh.material];

    materials.forEach((material) => {
      const mat = material as THREE.MeshStandardMaterial;
      mat.color?.copy(lampColor);
      mat.emissive?.copy(lampColor);
      mat.emissiveIntensity = active ? 2 : 0;
      mat.needsUpdate = true;
    });
  });
}

function applyTrafficPhase(refs: SceneRefs) {
  // Determine the explicit state for each direction:
  //   "green"  — this direction has a green light
  //   "yellow" — this direction is transitioning from green to red
  //   "red"    — this direction is red

  let hState: "green" | "yellow" | "red";
  let vState: "green" | "yellow" | "red";

  if (refs.trafficPhase === "horizontal") {
    hState = "green";
    vState = "red";
  } else if (refs.trafficPhase === "vertical") {
    hState = "red";
    vState = "green";
  } else if (refs.trafficPhase === "all_red") {
    hState = "red";
    vState = "red";
  } else {
    // yellow_to_red: the direction that WAS green is now yellowing.
    // nextPhase is the direction that WILL get green next, so the
    // direction that is currently yellowing is the OPPOSITE of nextPhase.
    if (refs.nextPhase === "vertical") {
      // horizontal was green → horizontal now yellow, vertical stays red
      hState = "yellow";
      vState = "red";
    } else {
      // vertical was green → vertical now yellow, horizontal stays red
      hState = "red";
      vState = "yellow";
    }
  }

  // Apply to lights 1 & 2 (horizontal direction)
  const setLight = (
    red: THREE.Object3D | null,
    yellow: THREE.Object3D | null,
    green: THREE.Object3D | null,
    state: "green" | "yellow" | "red",
  ) => {
    setLampVisual(red, "red", state === "red");
    setLampVisual(yellow, "yellow", state === "yellow");
    setLampVisual(green, "green", state === "green");
  };

  setLight(refs.redMesh, refs.yellowMesh, refs.greenMesh, hState);
  setLight(refs.redMesh2, refs.yellowMesh2, refs.greenMesh2, hState);
  setLight(refs.redMesh3, refs.yellowMesh3, refs.greenMesh3, vState);
  setLight(refs.redMesh4, refs.yellowMesh4, refs.greenMesh4, vState);
}

function inIntersection(car: CarInstance, refs: SceneRefs): boolean {
  const cx = car.direction === 1 || car.direction === -1 ? car.posX : car.laneX;
  const cz =
    car.direction === "down" || car.direction === "up" ? car.posZ : car.laneZ;
  const dx = cx - refs.intersectionCenterX;
  const dz = cz - refs.intersectionCenterZ;
  return dx * dx + dz * dz < refs.intersectionRadius * refs.intersectionRadius;
}

// ─── Compute yellow-light target speed for a car ──────────────────────────────
// Returns a speed cap based on how close the car is to the stop line during yellow.
// - Far away  → slow to YELLOW_SLOW_FACTOR * desired (cautious approach)
// - Very close → already past the point of no return, keep going (no sudden stop)
// - Past the stop line → no restriction
function yellowTargetSpeed(car: CarInstance, refs: SceneRefs): number {
  let stopLine = 0;
  let dist = 0;
  const dir = car.direction;
  const hardStopGap = HARD_STOP_GAP * refs.routeScale;
  const yellowBrakeDist = YELLOW_BRAKE_DIST * refs.routeScale;

  if (dir === -1) {
    stopLine = refs.stopLineRightToLeft;
    dist = car.posX - stopLine; // positive = approaching
  } else if (dir === 1) {
    stopLine = refs.stopLineLeftToRight;
    dist = stopLine - car.posX;
  } else if (dir === "down") {
    stopLine = refs.stopLineTopToBottom;
    dist = stopLine - car.posZ;
  } else if (dir === "up") {
    stopLine = refs.stopLineBottomToTop;
    dist = car.posZ - stopLine;
  }

  if (dist <= 0) {
    // Already past stop line — no restriction, proceed through intersection
    return car.desiredSpeed;
  }

  if (dist <= hardStopGap * 2) {
    // Committed to stopping — full stop
    return 0;
  }

  if (dist <= yellowBrakeDist) {
    // Gradual speed reduction: linearly ramp from full slow to stop over the brake zone
    const t =
      (dist - hardStopGap * 2) / (yellowBrakeDist - hardStopGap * 2);
    // At dist=YELLOW_BRAKE_DIST: speed = YELLOW_SLOW_FACTOR * desired
    // At dist=HARD_STOP_GAP*2:  speed = 0
    return car.desiredSpeed * YELLOW_SLOW_FACTOR * t;
  }

  // Outside brake zone — gentle slow-down as a heads-up
  return car.desiredSpeed * YELLOW_SLOW_FACTOR;
}

function updateLane(
  laneCars: CarInstance[],
  dt: number,
  refs: SceneRefs,
  trafficPhase: SceneRefs["trafficPhase"],
) {
  dt = Math.min(dt, 0.08);
  const dir = laneCars[0]?.direction ?? 1;
  const isZ = dir === "down" || dir === "up";

  let minBound: number, maxBound: number;
  if (dir === 1) {
    minBound = refs.roadMinX;
    maxBound = refs.roadMaxX;
  } else if (dir === -1) {
    minBound = refs.roadMinX2;
    maxBound = refs.roadMaxX2;
  } else if (dir === "down") {
    minBound = refs.roadMinZ;
    maxBound = refs.roadMaxZ;
  } else {
    minBound = refs.roadMinZ2;
    maxBound = refs.roadMaxZ2;
  }

  const roadLen = maxBound - minBound;
  const safeGap = SAFE_GAP * refs.routeScale;
  const hardStopGap = HARD_STOP_GAP * refs.routeScale;

  if (dir === 1) laneCars.sort((a, b) => b.posX - a.posX);
  if (dir === -1) laneCars.sort((a, b) => a.posX - b.posX);
  if (dir === "down") laneCars.sort((a, b) => b.posZ - a.posZ);
  if (dir === "up") laneCars.sort((a, b) => a.posZ - b.posZ);

  const isHorizontal = dir === 1 || dir === -1;
  const isYellowPhase = trafficPhase === "yellow_to_red";
  const isYellowForLane =
    isYellowPhase &&
    ((refs.nextPhase === "vertical" && isHorizontal) ||
      (refs.nextPhase === "horizontal" && !isHorizontal));
  // Full red: all_red, or wrong direction is currently green
  const isFullRed =
    trafficPhase === "all_red" ||
    (isYellowPhase && !isYellowForLane) ||
    (isHorizontal && trafficPhase === "vertical") ||
    (!isHorizontal && trafficPhase === "horizontal");

  for (let i = 0; i < laneCars.length; i++) {
    const car = laneCars[i];
    let targetSpeed = car.desiredSpeed;
    let positionLocked = false;

    // ── Intersection slow-down (when green / going through) ──────────────
    if (!isFullRed && !isYellowForLane && inIntersection(car, refs)) {
      targetSpeed = Math.min(targetSpeed, car.desiredSpeed * 0.55);
    }

    // ── Yellow light: gradual slow-down toward stop line ─────────────────
    if (isYellowForLane) {
      const yellowCap = yellowTargetSpeed(car, refs);
      targetSpeed = Math.min(targetSpeed, yellowCap);
    }

    // ── Full red: hard stop at stop line ─────────────────────────────────
    if (isFullRed) {
      let stopLine = 0;
      let dist = 0;
      if (dir === -1) {
        stopLine = refs.stopLineRightToLeft;
        dist = car.posX - stopLine;
      } else if (dir === 1) {
        stopLine = refs.stopLineLeftToRight;
        dist = stopLine - car.posX;
      } else if (dir === "down") {
        stopLine = refs.stopLineTopToBottom;
        dist = stopLine - car.posZ;
      } else if (dir === "up") {
        stopLine = refs.stopLineBottomToTop;
        dist = car.posZ - stopLine;
      }

      if (dist > 0) {
        const brakeDist = safeGap * 7;
        if (dist <= hardStopGap) {
          car.currentSpeed = 0;
          if (dir === -1) car.posX = stopLine + hardStopGap;
          else if (dir === 1) car.posX = stopLine - hardStopGap;
          else if (dir === "down") car.posZ = stopLine - hardStopGap;
          else if (dir === "up") car.posZ = stopLine + hardStopGap;
          placeCarModel(car);
          positionLocked = true;
        } else if (dist < brakeDist) {
          const t = (dist - hardStopGap) / (brakeDist - hardStopGap);
          targetSpeed = Math.max(0, car.desiredSpeed * t * t);
        }
      }
    }

    // ── Car-following (collision avoidance) ──────────────────────────────
    if (i > 0 && !positionLocked) {
      const leader = laneCars[i - 1];
      let gap: number;
      if (isZ) {
        const leaderHalf = leader.halfLenZ;
        const carHalf = car.halfLenZ;
        gap =
          dir === "down"
            ? leader.posZ - car.posZ - leaderHalf - carHalf
            : car.posZ - leader.posZ - leaderHalf - carHalf;
        if (gap < -roadLen / 2) gap += roadLen;
      } else {
        const leaderHalf = leader.halfLen;
        const carHalf = car.halfLen;
        gap =
          dir === 1
            ? leader.posX - car.posX - leaderHalf - carHalf
            : car.posX - leader.posX - leaderHalf - carHalf;
        if (gap < -roadLen / 2) gap += roadLen;
      }
      gap = Math.max(gap, 0);

      if (gap <= hardStopGap) {
        // ── Hard stop: physically clamp position behind leader ────────────
        car.currentSpeed = 0;
        if (isZ) {
          const leaderHalf = leader.halfLenZ;
          const carHalf = car.halfLenZ;
          const newPosZ =
            dir === "down"
              ? leader.posZ - leaderHalf - carHalf - hardStopGap
              : leader.posZ + leaderHalf + carHalf + hardStopGap;
          if (newPosZ >= minBound && newPosZ <= maxBound) car.posZ = newPosZ;
        } else {
          const leaderHalf = leader.halfLen;
          const carHalf = car.halfLen;
          const newPosX =
            dir === 1
              ? leader.posX - leaderHalf - carHalf - hardStopGap
              : leader.posX + leaderHalf + carHalf + hardStopGap;
          if (newPosX >= minBound && newPosX <= maxBound) car.posX = newPosX;
        }
        placeCarModel(car);
        positionLocked = true;
      } else if (gap < safeGap * 1.5) {
        // ── Soft follow: match leader speed, scaled by gap ────────────────
        const t = (gap - hardStopGap) / (safeGap * 1.5 - hardStopGap);
        targetSpeed = Math.min(
          targetSpeed,
          Math.max(0, leader.currentSpeed * Math.min(t, 1)),
        );
      } else if (gap < safeGap * 2.5) {
        // ── Approach zone: don't exceed leader ───────────────────────────
        targetSpeed = Math.min(targetSpeed, leader.currentSpeed);
      }
    }

    if (positionLocked) continue;

    // ── Speed smoothing ──────────────────────────────────────────────────
    const blend = targetSpeed < car.currentSpeed ? DECEL_RATE : ACCEL_RATE;
    car.currentSpeed += (targetSpeed - car.currentSpeed) * blend;
    car.currentSpeed = Math.max(0, car.currentSpeed);

    // ── Position update + wrap ───────────────────────────────────────────
    if (isZ) {
      car.posZ += (dir === "down" ? 1 : -1) * car.currentSpeed * dt;
      if (car.posZ > maxBound) car.posZ = minBound + (car.posZ - maxBound);
      if (car.posZ < minBound) car.posZ = maxBound - (minBound - car.posZ);
    } else {
      car.posX += (dir === 1 ? 1 : -1) * car.currentSpeed * dt;
      if (car.posX > maxBound) car.posX = minBound + (car.posX - maxBound);
      if (car.posX < minBound) car.posX = maxBound - (minBound - car.posX);
    }

    placeCarModel(car);
  }
}

// ─── Design tokens ────────────────────────────────────────────────────────────
const T = {
  bg: "#0d1117",
  surface: "#161b22",
  border: "#21262d",
  accent: "#1f6feb",
  textPri: "#c9d1d9",
  textSec: "#8b949e",
  textMuted: "#484f58",
  green: "#3fb950",
  red: "#f85149",
  yellow: "#d29922",
  blue: "#79c0ff",
  purple: "#bc8cff",
  orange: "#e87031",
} as const;

// ─── SVG Icon helpers ──────────────────────────────────────────────────────────
const Ico = (d: React.ReactNode, size = 13) => (
  <svg
    width={size}
    height={size}
    viewBox="0 0 16 16"
    fill="none"
    stroke="currentColor"
    strokeWidth="1.5"
    strokeLinecap="round"
    strokeLinejoin="round"
  >
    {d}
  </svg>
);

const Icons = {
  Select: () =>
    Ico(<path d="M3 2l10 6-5.5 1.5L6 15z" fill="currentColor" stroke="none" />),
  Move: () =>
    Ico(
      <>
        <path d="M8 2v12M2 8h12" />
        <path d="M5 5l3-3 3 3M11 11l-3 3-3-3M5 11l-3-3 3-3M11 5l3 3-3 3" />
      </>,
    ),
  Rotate: () =>
    Ico(
      <>
        <path d="M12 4a6 6 0 1 1-8 0" />
        <path d="M10 2l2 2-2 2" />
      </>,
    ),
  Undo: () =>
    Ico(
      <>
        <path d="M2 6h7a4 4 0 0 1 0 8H5" />
        <path d="M2 6l3-3-3-3" />
      </>,
    ),
  Redo: () =>
    Ico(
      <>
        <path d="M14 6H7a4 4 0 0 0 0 8h4" />
        <path d="M14 6l-3-3 3-3" />
      </>,
    ),
  Grid: () =>
    Ico(
      <>
        <rect x="1" y="1" width="6" height="6" rx="1" />
        <rect x="9" y="1" width="6" height="6" rx="1" />
        <rect x="1" y="9" width="6" height="6" rx="1" />
        <rect x="9" y="9" width="6" height="6" rx="1" />
      </>,
    ),
  ZoomIn: () =>
    Ico(
      <>
        <circle cx="7" cy="7" r="5" />
        <path d="M12 12l2 2M5 7h4M7 5v4" />
      </>,
    ),
  ZoomOut: () =>
    Ico(
      <>
        <circle cx="7" cy="7" r="5" />
        <path d="M12 12l2 2M5 7h4" />
      </>,
    ),
  FitAll: () => Ico(<path d="M1 5V2h3M12 2h3v3M1 11v3h3M12 14h3v-3" />),
  Camera: () =>
    Ico(
      <>
        <path d="M1 5a2 2 0 0 1 2-2h1l1-1h4l1 1h1a2 2 0 0 1 2 2v7a2 2 0 0 1-2 2H3a2 2 0 0 1-2-2z" />
        <circle cx="8" cy="9" r="2.5" />
      </>,
      13,
    ),
  Play: () => (
    <svg width="12" height="12" viewBox="0 0 16 16" fill="currentColor">
      <polygon points="4 2 14 8 4 14" />
    </svg>
  ),
  Pause: () => (
    <svg width="12" height="12" viewBox="0 0 16 16" fill="currentColor">
      <rect x="3" y="2" width="4" height="12" />
      <rect x="9" y="2" width="4" height="12" />
    </svg>
  ),
  Reset: () =>
    Ico(
      <>
        <path d="M3 8a5 5 0 1 0 5-5 5.5 5.5 0 0 0-3.5 1.3L3 6" />
        <path d="M3 3v3h3" />
      </>,
      12,
    ),
};

// ─── Small reusable components ─────────────────────────────────────────────────
const Divider = () => (
  <div style={{ height: 1, background: T.border, margin: "2px 0" }} />
);

const PanelLabel = ({ children }: { children: React.ReactNode }) => (
  <span
    style={{
      display: "block",
      fontSize: 10,
      fontWeight: 600,
      color: T.textMuted,
      textTransform: "uppercase",
      letterSpacing: "0.08em",
      marginBottom: 8,
    }}
  >
    {children}
  </span>
);

const IconBtn = ({
  onClick,
  title,
  active = false,
  children,
  color,
}: {
  onClick?: () => void;
  title?: string;
  active?: boolean;
  children: React.ReactNode;
  color?: string;
}) => (
  <button
    onClick={onClick}
    title={title}
    style={{
      width: 28,
      height: 28,
      borderRadius: 5,
      cursor: "pointer",
      display: "flex",
      alignItems: "center",
      justifyContent: "center",
      background: active ? `${T.accent}22` : T.surface,
      border: `1px solid ${active ? T.accent + "66" : T.border}`,
      color: color ?? (active ? T.blue : T.textSec),
      transition: "all 0.12s",
    }}
  >
    {children}
  </button>
);

const Indicator = ({ on }: { on: boolean }) => (
  <span
    style={{
      display: "inline-block",
      width: 8,
      height: 8,
      borderRadius: "50%",
      background: on ? T.green : T.red,
      boxShadow: `0 0 5px ${on ? T.green : T.red}66`,
      flexShrink: 0,
    }}
  />
);

const Compass = ({ angle }: { angle: number }) => (
  <svg
    width="34"
    height="34"
    viewBox="0 0 34 34"
    style={{
      transform: `rotate(${angle}deg)`,
      transition: "transform 0.1s linear",
    }}
  >
    <circle
      cx="17"
      cy="17"
      r="16"
      fill={T.surface}
      stroke={T.border}
      strokeWidth="0.75"
    />
    <polygon points="17,5 20,17 17,14 14,17" fill={T.red} />
    <polygon points="17,29 20,17 17,20 14,17" fill={T.textMuted} />
    <text
      x="17"
      y="3.5"
      textAnchor="middle"
      fontSize="5"
      fill={T.textMuted}
      fontFamily="sans-serif"
    >
      N
    </text>
    <text
      x="17"
      y="33"
      textAnchor="middle"
      fontSize="5"
      fill={T.textMuted}
      fontFamily="sans-serif"
    >
      S
    </text>
    <text
      x="2"
      y="18.5"
      textAnchor="middle"
      fontSize="5"
      fill={T.textMuted}
      fontFamily="sans-serif"
    >
      W
    </text>
    <text
      x="32"
      y="18.5"
      textAnchor="middle"
      fontSize="5"
      fill={T.textMuted}
      fontFamily="sans-serif"
    >
      E
    </text>
  </svg>
);

// ─── Component ────────────────────────────────────────────────────────────────

const MapOverlay = ({
  sceneRef,
}: {
  sceneRef: React.RefObject<SceneRefs | null>;
}) => {
  const canvasRef = useRef<HTMLCanvasElement>(null);

  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const ctx = canvas.getContext("2d")!;
    let animId: number;

    const W = canvas.width;
    const H = canvas.height;

    const draw = () => {
      animId = requestAnimationFrame(draw);
      ctx.clearRect(0, 0, W, H);

      const refs = sceneRef.current;

      // Use actual road bounds from refs, fallback while loading
      const ZOOM = 45; // lower = more zoomed in, higher = more zoomed out
      const CENTER_X =
        refs?.intersectionCenterX ??
        (STREET_ROAD_VERTICAL_MIN_X + STREET_ROAD_VERTICAL_MAX_X) / 2;
      const CENTER_Z =
        refs?.intersectionCenterZ ??
        (STREET_ROAD_HORIZONTAL_MIN_Z + STREET_ROAD_HORIZONTAL_MAX_Z) / 2;

      const minX = CENTER_X - ZOOM;
      const maxX = CENTER_X + ZOOM;
      const minZ = CENTER_Z - ZOOM;
      const maxZ = CENTER_Z + ZOOM;

      const toScreen = (wx: number, wz: number) => ({
        x: ((wx - minX) / (maxX - minX)) * W,
        y: ((wz - minZ) / (maxZ - minZ)) * H,
      });

      // Background (grass/ground)
      ctx.fillStyle = "#939393";
      ctx.fillRect(0, 0, W, H);

      if (!refs) {
        ctx.strokeStyle = "#21262d";
        ctx.lineWidth = 1;
        ctx.strokeRect(0, 0, W, H);
        animId = requestAnimationFrame(draw);
        return;
      }

      // ── Draw horizontal road (all laneZ values from configs: -3,-2,4,5,6)
      // Figure out road band from actual car lane positions
      const hLaneZs =
        refs.cars.length > 0
          ? refs.cars
              .filter((c) => c.direction === 1 || c.direction === -1)
              .map((c) => c.laneZ)
          : CAR_CONFIGS.filter(
              (c) => c.direction === 1 || c.direction === -1,
            ).map((c) => routeZ(refs, c.laneZ));
      const vLaneXs =
        refs.cars.length > 0
          ? refs.cars
              .filter((c) => c.direction === "down" || c.direction === "up")
              .map((c) => c.laneX)
          : CAR_CONFIGS.filter(
              (c) => c.direction === "down" || c.direction === "up",
            ).map((c) => routeX(refs, c.laneX));

      const hRoadMinZ = Math.min(...hLaneZs) - 3;
      const hRoadMaxZ = Math.max(...hLaneZs) + 3;
      const vRoadMinX = Math.min(...vLaneXs) - 3;
      const vRoadMaxX = Math.max(...vLaneXs) + 3;

      // Horizontal road band
      const hTop = toScreen(0, hRoadMinZ);
      const hBot = toScreen(0, hRoadMaxZ);
      ctx.fillStyle = "#2d3340";
      ctx.fillRect(0, hTop.y, W, hBot.y - hTop.y);

      // Vertical road band
      const vLeft = toScreen(vRoadMinX, 0);
      const vRight = toScreen(vRoadMaxX, 0);
      ctx.fillStyle = "#2d3340";
      ctx.fillRect(vLeft.x, 0, vRight.x - vLeft.x, H);

      // Intersection box (slightly darker)
      ctx.fillStyle = "#262b38";
      ctx.fillRect(vLeft.x, hTop.y, vRight.x - vLeft.x, hBot.y - hTop.y);

      // Lane divider lines (dashed white) — one per lane
      ctx.strokeStyle = "#ffffff33";
      ctx.lineWidth = 0.5;
      ctx.setLineDash([3, 4]);
      const uniqueHLanes = [...new Set(hLaneZs)].sort((a, b) => a - b);
      for (const lz of uniqueHLanes) {
        const { y } = toScreen(0, lz);
        ctx.beginPath();
        ctx.moveTo(0, y);
        ctx.lineTo(W, y);
        ctx.stroke();
      }
      const uniqueVLanes = [...new Set(vLaneXs)].sort((a, b) => a - b);
      for (const lx of uniqueVLanes) {
        const { x } = toScreen(lx, 0);
        ctx.beginPath();
        ctx.moveTo(x, 0);
        ctx.lineTo(x, H);
        ctx.stroke();
      }

      // Center divider lines (yellow dashed)
      ctx.strokeStyle = "#d29922";
      ctx.lineWidth = 1;
      ctx.setLineDash([4, 4]);
      const hMidZ = (hRoadMinZ + hRoadMaxZ) / 2;
      const { y: hMidY } = toScreen(0, hMidZ);
      ctx.beginPath();
      ctx.moveTo(0, hMidY);
      ctx.lineTo(W, hMidY);
      ctx.stroke();
      const vMidX = (vRoadMinX + vRoadMaxX) / 2;
      const { x: vMidScreenX } = toScreen(vMidX, 0);
      ctx.beginPath();
      ctx.moveTo(vMidScreenX, 0);
      ctx.lineTo(vMidScreenX, H);
      ctx.stroke();
      ctx.setLineDash([]);

      // ── Cars ──────────────────────────────────────────────────────────
      const CAR_COLORS: Record<string, string> = {
        "1": "#4a9eff",
        "-1": "#e87031",
        down: "#3fb950",
        up: "#bc8cff",
      };

      for (const car of refs.cars) {
        if (!car.model) continue;

        // Exact world position — same logic as placeCarModel
        let wx: number, wz: number;
        if (car.direction === 1 || car.direction === -1) {
          wx = car.posX;
          wz = car.laneZ;
        } else {
          wx = car.laneX;
          wz = car.posZ;
        }

        const { x, y } = toScreen(wx, wz);

        // Skip if off-canvas
        if (x < 0 || x > W || y < 0 || y > H) continue;

        const speedRatio =
          car.desiredSpeed > 0 ? car.currentSpeed / car.desiredSpeed : 1;
        const color =
          speedRatio < 0.12
            ? "#f85149"
            : (CAR_COLORS[String(car.direction)] ?? "#ffffff");

        // Draw car as a small oriented rectangle
        const isHoriz = car.direction === 1 || car.direction === -1;
        const carW = isHoriz ? 6 : 5;
        const carH = isHoriz ? 6 : 5;

        ctx.save();
        ctx.translate(x, y);
        ctx.fillStyle = color;
        ctx.fillRect(-carW / 2, -carH / 2, carW, carH);
        ctx.restore();
      }

      // Border
      ctx.strokeStyle = "#21262d";
      ctx.lineWidth = 1;
      ctx.setLineDash([]);
      ctx.strokeRect(0, 0, W, H);
    };

    draw();
    return () => cancelAnimationFrame(animId);
  }, [sceneRef]);

  return (
    <canvas
      ref={canvasRef}
      width={260}
      height={160}
      style={{ display: "block", borderRadius: 6 }}
    />
  );
};

const RoadScene = () => {
  const mountRef = useRef<HTMLDivElement | null>(null);
  const sceneRef = useRef<SceneRefs | null>(null);
  const cctvCanvasRefs = useRef<
    Partial<Record<CctvCameraKey, HTMLCanvasElement | null>>
  >({});

  const [env, setEnvState] = useState<EnvKey>("day");
  const [activeView, setActiveView] = useState<ViewKey>("perspective");
  const [activeTool, setActiveTool] = useState<ToolKey>("orbit");
  const [compassAngle, setCompassAngle] = useState(0);
  const [sunVal, setSunVal] = useState(80);
  const [ambVal, setAmbVal] = useState(50);
  const [wireframe, setWireframe] = useState(false);
  const [playing, setPlaying] = useState(false);
  const [mode3D, setMode3D] = useState(true);
  const [timelineProgress, setTimelineProgress] = useState(0);
  const [duration, setDuration] = useState(30);
  const [elapsedDisplay, setElapsedDisplay] = useState("0:00");
  const [trafficPhaseDisplay, setTrafficPhaseDisplay] = useState<
    "horizontal" | "vertical"
  >("horizontal");
  const [phaseTimerDisplay, setPhaseTimerDisplay] =
    useState(BASE_GREEN_DURATION);
  const [phaseDurationDisplay, setPhaseDurationDisplay] =
    useState(BASE_GREEN_DURATION);
  // Track yellow state for UI indicator
  const [isYellowPhase, setIsYellowPhase] = useState(false);
  const [, forceUpdate] = useState(0);

  useEffect(() => {
    if (!mountRef.current) return;
    const container = mountRef.current;
    let frustumSize = 14;

    const scene = new THREE.Scene();
    scene.background = new THREE.Color(ENV_CONFIG.day.bg);

    const aspect = container.clientWidth / container.clientHeight;
    const camera = new THREE.OrthographicCamera(
      (-frustumSize * aspect) / 2,
      (frustumSize * aspect) / 2,
      frustumSize / 2,
      -frustumSize / 2,
      -2000,
      2000,
    );
    camera.position.set(20, 18, 28);
    camera.lookAt(0, 0, 0);

    const renderer = new THREE.WebGLRenderer({
      antialias: false,
      preserveDrawingBuffer: false,
      powerPreference: "high-performance",
    });
    renderer.setSize(container.clientWidth, container.clientHeight);
    renderer.setPixelRatio(Math.min(window.devicePixelRatio, 1.5));
    renderer.shadowMap.enabled = false;
    container.appendChild(renderer.domElement);
    const cctvTargets: Partial<Record<CctvCameraKey, THREE.WebGLRenderTarget>> =
      {};
    const cctvPixels: Partial<Record<CctvCameraKey, Uint8Array>> = {};
    let lastCctvRender = 0;

    const controls = new OrbitControls(camera, renderer.domElement);
    controls.enableDamping = true;
    controls.dampingFactor = 0.08;
    controls.rotateSpeed = 0.8;
    controls.zoomSpeed = 1.5;
    controls.panSpeed = 1.0;
    controls.minPolarAngle = 0;
    controls.maxPolarAngle = Math.PI;
    controls.minZoom = 0.1;
    controls.maxZoom = 20;
    controls.update();

    const keyLight = new THREE.DirectionalLight(0xffffff, 1.2);
    keyLight.position.set(50, 80, 50);
    scene.add(keyLight);
    const fillLight = new THREE.DirectionalLight(0xffffff, 0.4);
    fillLight.position.set(-50, 40, -30);
    scene.add(fillLight);
    const ambientLight = new THREE.AmbientLight(0xffffff, 0.6);
    scene.add(ambientLight);

    const refs: SceneRefs = {
      camera,
      controls,
      scene,
      renderer,
      keyLight,
      ambientLight,
      cctvCameras: {},
      models: [],
      frustumSize,
      roadMinX: -20,
      roadMaxX: 20,
      roadMinX2: -20,
      roadMaxX2: 20,
      roadMinZ: -20,
      roadMaxZ: 20,
      roadMinZ2: -20,
      roadMaxZ2: 20,
      roadY: 0,
      routeOriginX: 0,
      routeOriginZ: 0,
      routeScale: EXPORTED_ROUTE_SCALE,
      stopLineRightToLeft:
        STREET_ROAD_VERTICAL_MAX_X + STREET_ROAD_STOP_GAP,
      stopLineLeftToRight: STREET_ROAD_VERTICAL_MIN_X - STREET_ROAD_STOP_GAP,
      stopLineTopToBottom:
        STREET_ROAD_HORIZONTAL_MIN_Z - STREET_ROAD_STOP_GAP,
      stopLineBottomToTop:
        STREET_ROAD_HORIZONTAL_MAX_Z + STREET_ROAD_STOP_GAP,
      intersectionCenterX:
        (STREET_ROAD_VERTICAL_MIN_X + STREET_ROAD_VERTICAL_MAX_X) / 2,
      intersectionCenterZ:
        (STREET_ROAD_HORIZONTAL_MIN_Z + STREET_ROAD_HORIZONTAL_MAX_Z) / 2,
      intersectionRadius:
        Math.max(
          STREET_ROAD_VERTICAL_MAX_X - STREET_ROAD_VERTICAL_MIN_X,
          STREET_ROAD_HORIZONTAL_MAX_Z - STREET_ROAD_HORIZONTAL_MIN_Z,
        ) / 2,
      cars: [],
      playing: false,
      timelineProgress: 0,
      duration: 30,
      elapsed: 0,
      lastTimestamp: 0,
      redMesh: null,
      greenMesh: null,
      yellowMesh: null,
      trafficPhase: "horizontal",
      nextPhase: "vertical",
      phaseTimer: BASE_GREEN_DURATION,
      currentPhaseDuration: BASE_GREEN_DURATION,
      redMesh2: null,
      greenMesh2: null,
      yellowMesh2: null,
      redMesh3: null,
      greenMesh3: null,
      yellowMesh3: null,
      redMesh4: null,
      greenMesh4: null,
      yellowMesh4: null,
    };
    sceneRef.current = refs;

    const renderCctvViews = (timestamp: number) => {
      if (timestamp - lastCctvRender < 100) return;
      lastCctvRender = timestamp;

      CCTV_CAMERA_KEYS.forEach((key) => {
        const cctvCamera = refs.cctvCameras[key];
        const canvas = cctvCanvasRefs.current[key];
        if (!cctvCamera || !canvas) return;

        const cssW = Math.max(1, Math.round(canvas.clientWidth));
        const cssH = Math.max(1, Math.round(canvas.clientHeight));
        const w = Math.min(360, cssW);
        const h = Math.min(220, cssH);
        if (w <= 1 || h <= 1) return;

        if (canvas.width !== w || canvas.height !== h) {
          canvas.width = w;
          canvas.height = h;
        }

        const existingTarget = cctvTargets[key];
        if (
          !existingTarget ||
          existingTarget.width !== w ||
          existingTarget.height !== h
        ) {
          existingTarget?.dispose();
          cctvTargets[key] = new THREE.WebGLRenderTarget(w, h, {
            depthBuffer: true,
            stencilBuffer: false,
          });
          cctvPixels[key] = new Uint8Array(w * h * 4);
        }

        const target = cctvTargets[key];
        const pixels = cctvPixels[key];
        const ctx = canvas.getContext("2d");
        if (!target || !pixels || !ctx) return;

        cctvCamera.aspect = w / h;
        cctvCamera.updateProjectionMatrix();
        renderer.setRenderTarget(target);
        renderer.setViewport(0, 0, w, h);
        renderer.setScissorTest(false);
        renderer.clear(true, true, true);
        renderer.render(scene, cctvCamera);
        renderer.readRenderTargetPixels(target, 0, 0, w, h, pixels);
        renderer.setRenderTarget(null);

        const image = ctx.createImageData(w, h);
        for (let row = 0; row < h; row++) {
          const srcStart = (h - row - 1) * w * 4;
          const dstStart = row * w * 4;
          image.data.set(pixels.subarray(srcStart, srcStart + w * 4), dstStart);
        }
        ctx.putImageData(image, 0, 0);
      });
    };

    const fitCamera = (box: THREE.Box3) => {
      const size = box.getSize(new THREE.Vector3());
      const center = box.getCenter(new THREE.Vector3());
      refs.frustumSize = Math.max(size.x, size.y, size.z) * 0.2;
      const a = container.clientWidth / container.clientHeight;
      camera.left = (-refs.frustumSize * a) / 2;
      camera.right = (refs.frustumSize * a) / 2;
      camera.top = refs.frustumSize / 2;
      camera.bottom = -refs.frustumSize / 2;
      camera.updateProjectionMatrix();
      controls.target.copy(center);
      const dist = refs.frustumSize * 1.5;
      camera.position.set(
        center.x + dist * -0.5,
        center.y + dist * 0.8,
        center.z + dist * 1.2,
      );
      camera.lookAt(center);
      controls.update();
    };

    const loader = new GLTFLoader();
    const load = (path: string): Promise<THREE.Object3D> =>
      new Promise((res, rej) =>
        loader.load(path, (g) => res(g.scene), undefined, rej),
      );

    Promise.all([
      load("/street_road.glb"),
      load("/street_walk_v2.glb"),
      load("/car_1.glb"),
      load("/car_2.glb"),
      load("/Light_1.glb"),
      load("/Light_2.glb"),
      load("/Light_3.glb"),
      load("/Light_4.glb"),
      load("/ground.glb"),
      load("/infa.glb"),
      load("/cctv.glb"),
    ])
      .then(
        ([
          road,
          walk,
          carTemplate1,
          carTemplate2,
          trafficLight,
          trafficLight2,
          trafficLight3,
          trafficLight4,
          ground,
          infa,
          cctv,
        ]) => {
          scene.add(ground);

          scene.add(road);
          refs.models.push(road);

          scene.add(infa);
          scene.add(walk);
          scene.add(cctv);

          refs.models.push(ground, infa, walk, cctv);
          cctv.traverse((child) => {
            if ((child as THREE.PerspectiveCamera).isPerspectiveCamera) {
              const key = child.name as CctvCameraKey;
              if (CCTV_CAMERA_KEYS.includes(key)) {
                refs.cctvCameras[key] = child as THREE.PerspectiveCamera;
              }
            }
          });

          const roadBox = new THREE.Box3().setFromObject(road);
          const roadCenter = roadBox.getCenter(new THREE.Vector3());
          refs.routeOriginX = roadCenter.x;
          refs.routeOriginZ = roadCenter.z;
          refs.routeScale = EXPORTED_ROUTE_SCALE;
          refs.stopLineRightToLeft =
            STREET_ROAD_VERTICAL_MAX_X + STREET_ROAD_STOP_GAP;
          refs.stopLineLeftToRight =
            STREET_ROAD_VERTICAL_MIN_X - STREET_ROAD_STOP_GAP;
          refs.stopLineTopToBottom =
            STREET_ROAD_HORIZONTAL_MIN_Z - STREET_ROAD_STOP_GAP;
          refs.stopLineBottomToTop =
            STREET_ROAD_HORIZONTAL_MAX_Z + STREET_ROAD_STOP_GAP;
          refs.intersectionCenterX =
            (STREET_ROAD_VERTICAL_MIN_X + STREET_ROAD_VERTICAL_MAX_X) / 2;
          refs.intersectionCenterZ =
            (STREET_ROAD_HORIZONTAL_MIN_Z + STREET_ROAD_HORIZONTAL_MAX_Z) / 2;
          refs.intersectionRadius =
            Math.max(
              STREET_ROAD_VERTICAL_MAX_X - STREET_ROAD_VERTICAL_MIN_X,
              STREET_ROAD_HORIZONTAL_MAX_Z - STREET_ROAD_HORIZONTAL_MIN_Z,
            ) / 2;

          refs.roadMinX = roadBox.min.x + 4;
          refs.roadMaxX = roadBox.max.x - 4;
          refs.roadMinX2 = refs.roadMinX;
          refs.roadMaxX2 = refs.roadMaxX;
          refs.roadMinZ = roadBox.min.z + 4;
          refs.roadMaxZ = roadBox.max.z - 4;
          refs.roadMinZ2 = refs.roadMinZ;
          refs.roadMaxZ2 = refs.roadMaxZ;
          refs.roadY = roadBox.min.y;

          const roadLen = refs.roadMaxX - refs.roadMinX;

          const prepareModel = (template: THREE.Object3D) => {
            const m = template.clone(true);
            m.traverse((child) => {
              if ((child as THREE.Mesh).isMesh) {
                const mesh = child as THREE.Mesh;
                mesh.material = Array.isArray(mesh.material)
                  ? mesh.material.map((mat) => mat.clone())
                  : (mesh.material as THREE.Material).clone();
              }
            });
            const b0 = new THREE.Box3().setFromObject(m);
            const sz = b0.getSize(new THREE.Vector3());
            const sf = (roadLen * 0.02) / Math.max(sz.x, 0.001);
            m.scale.setScalar(sf);
            const nb = new THREE.Box3().setFromObject(m);
            const nc = nb.getCenter(new THREE.Vector3());
            m.position.x -= nc.x;
            m.position.z -= nc.z;
            const nb2 = new THREE.Box3().setFromObject(m);
            m.position.y += refs.roadY - nb2.min.y;
            const nb3 = new THREE.Box3().setFromObject(m);
            const nb3Size = nb3.getSize(new THREE.Vector3());
            return {
              model: m,
              halfLen: nb3Size.x / 2,
              halfLenZ: Math.max(nb3Size.z / 2, nb3Size.x / 2),
            };
          };

          const placeLight = (
            light: THREE.Object3D,
            redRef: keyof SceneRefs,
            yellowRef: keyof SceneRefs,
            greenRef: keyof SceneRefs,
            startRed: boolean,
          ) => {
            scene.add(light);
            refs.models.push(light);
            light.traverse((child) => {
              const n = child.name.split(".")[0]; // strip Blender .001 suffixes

              if (matchesLampColor(n, "red")) {
                (refs as any)[redRef] = child;
              }
              if (matchesLampColor(n, "yellow")) {
                (refs as any)[yellowRef] = child;
              }
              if (matchesLampColor(n, "green")) {
                (refs as any)[greenRef] = child;
              }
            });

            const redObj = (refs as any)[redRef] as THREE.Object3D | null;
            const yellowObj = (refs as any)[yellowRef] as THREE.Object3D | null;
            const greenObj = (refs as any)[greenRef] as THREE.Object3D | null;
            setLampVisual(redObj, "red", startRed);
            setLampVisual(yellowObj, "yellow", false); // yellow always off at start
            setLampVisual(greenObj, "green", !startRed);
          };

          placeLight(
            trafficLight,
            "redMesh",
            "yellowMesh",
            "greenMesh",
            false,
          );
          placeLight(
            trafficLight2,
            "redMesh2",
            "yellowMesh2",
            "greenMesh2",
            false,
          );
          placeLight(
            trafficLight3,
            "redMesh3",
            "yellowMesh3",
            "greenMesh3",
            true,
          );
          placeLight(
            trafficLight4,
            "redMesh4",
            "yellowMesh4",
            "greenMesh4",
            true,
          );
          applyTrafficPhase(refs);

          const sceneBox = new THREE.Box3();
          refs.models.forEach((m) => sceneBox.expandByObject(m));
          fitCamera(sceneBox);

          CAR_CONFIGS.forEach((cfg) => {
            const template = cfg.modelIndex === 0 ? carTemplate1 : carTemplate2;
            const { model, halfLen, halfLenZ } = prepareModel(template);
            const isZ = cfg.direction === "down" || cfg.direction === "up";
            let startX = 0,
              startZ = 0;
            if (!isZ) {
              startX =
                cfg.direction === 1
                  ? refs.roadMinX +
                    cfg.startFraction * (refs.roadMaxX - refs.roadMinX)
                  : refs.roadMaxX2 -
                    cfg.startFraction * (refs.roadMaxX2 - refs.roadMinX2);
            } else {
              startZ =
                cfg.direction === "down"
                  ? refs.roadMinZ +
                    cfg.startFraction * (refs.roadMaxZ - refs.roadMinZ)
                  : refs.roadMaxZ2 -
                    cfg.startFraction * (refs.roadMaxZ2 - refs.roadMinZ2);
            }
            const car: CarInstance = {
              model,
              posX: startX,
              posZ: startZ,
              desiredSpeed: cfg.desiredSpeed * refs.routeScale,
              currentSpeed: cfg.desiredSpeed * refs.routeScale,
              laneZ: laneZFor(refs, cfg),
              laneX: laneXFor(refs, cfg),
              halfLen,
              halfLenZ,
              modelIndex: cfg.modelIndex,
              direction: cfg.direction,
            };
            scene.add(model);
            placeCarModel(car);
            refs.cars.push(car);
          });
        },
      )
      .catch(console.error);

    let animId: number;
    let uiTick = 0;

    const animate = (timestamp: number) => {
      animId = requestAnimationFrame(animate);
      controls.update();

      if (refs.playing && refs.lastTimestamp > 0) {
        const dt = Math.min((timestamp - refs.lastTimestamp) / 1000, 0.08);
        refs.elapsed += dt;
        if (refs.elapsed >= refs.duration) refs.elapsed %= refs.duration;
        refs.timelineProgress = refs.elapsed / refs.duration;

        // ── Traffic phase state machine ──────────────────────────────────
        refs.phaseTimer -= dt;
        if (refs.phaseTimer <= 0) {
          if (refs.trafficPhase === "yellow_to_red") {
            refs.trafficPhase = "all_red";
            applyTrafficPhase(refs);
            refs.phaseTimer = ALL_RED_DURATION;
            refs.currentPhaseDuration = ALL_RED_DURATION;
          } else if (refs.trafficPhase === "all_red") {
            refs.trafficPhase = refs.nextPhase;
            applyTrafficPhase(refs);
            const nextDirs: Array<CarInstance["direction"]> =
              refs.trafficPhase === "horizontal" ? [1, -1] : ["down", "up"];
            refs.currentPhaseDuration = computePhaseDuration(
              refs.cars,
              nextDirs,
            );
            refs.phaseTimer = refs.currentPhaseDuration;
          } else {
            refs.nextPhase =
              refs.trafficPhase === "horizontal" ? "vertical" : "horizontal";
            refs.trafficPhase = "yellow_to_red";
            applyTrafficPhase(refs);
            refs.phaseTimer = YELLOW_DURATION;
            refs.currentPhaseDuration = YELLOW_DURATION;
          }
        }

        const laneMap = new Map<string, CarInstance[]>();
        for (const car of refs.cars) {
          if (!car.model) continue;
          const isZ = car.direction === "down" || car.direction === "up";
          const key = isZ
            ? `zx${Math.round(car.laneX * 10)}_${car.direction}`
            : `z${Math.round(car.laneZ * 10)}_${car.direction}`;
          if (!laneMap.has(key)) laneMap.set(key, []);
          laneMap.get(key)!.push(car);
        }
        laneMap.forEach((cars) =>
          updateLane(cars, dt, refs, refs.trafficPhase),
        );

        uiTick++;
        if (uiTick % 6 === 0) {
          setTimelineProgress(refs.timelineProgress);
          setElapsedDisplay(fmtTime(refs.elapsed));
          if (
            refs.trafficPhase === "horizontal" ||
            refs.trafficPhase === "vertical"
          ) {
            setTrafficPhaseDisplay(refs.trafficPhase);
            setIsYellowPhase(false);
          } else if (refs.trafficPhase === "yellow_to_red") {
            setIsYellowPhase(true);
          } else {
            setIsYellowPhase(false);
          }
          setPhaseTimerDisplay(Math.ceil(refs.phaseTimer));
          setPhaseDurationDisplay(refs.currentPhaseDuration);
          forceUpdate((n) => n + 1);
        }
      }

      refs.lastTimestamp = timestamp;
      setCompassAngle((controls.getAzimuthalAngle() * 180) / Math.PI);
      renderer.setViewport(
        0,
        0,
        renderer.domElement.width,
        renderer.domElement.height,
      );
      renderer.setScissorTest(false);
      renderer.render(scene, camera);
      renderCctvViews(timestamp);
    };
    requestAnimationFrame(animate);

    const handleResize = () => {
      const w = container.clientWidth,
        h = container.clientHeight,
        a = w / h;
      const fs = refs.frustumSize;
      camera.left = (-fs * a) / 2;
      camera.right = (fs * a) / 2;
      camera.top = fs / 2;
      camera.bottom = -fs / 2;
      camera.updateProjectionMatrix();
      renderer.setSize(w, h);
    };
    window.addEventListener("resize", handleResize);

    return () => {
      cancelAnimationFrame(animId);
      window.removeEventListener("resize", handleResize);
      controls.dispose();
      CCTV_CAMERA_KEYS.forEach((key) => {
        cctvTargets[key]?.dispose();
      });
      renderer.dispose();
      container.removeChild(renderer.domElement);
    };
  }, []);

  useEffect(() => {
    if (sceneRef.current) sceneRef.current.duration = duration;
  }, [duration]);

  const handlePlay = useCallback(() => {
    if (sceneRef.current) {
      sceneRef.current.playing = true;
      setPlaying(true);
    }
  }, []);
  const handlePause = useCallback(() => {
    if (sceneRef.current) {
      sceneRef.current.playing = false;
      setPlaying(false);
    }
  }, []);

  const handleReset = useCallback(() => {
    const r = sceneRef.current;
    if (!r) return;
    r.playing = false;
    r.elapsed = 0;
    r.timelineProgress = 0;
    r.trafficPhase = "horizontal";
    r.nextPhase = "vertical";
    r.phaseTimer = BASE_GREEN_DURATION;
    r.currentPhaseDuration = BASE_GREEN_DURATION;
    applyTrafficPhase(r);
    CAR_CONFIGS.forEach((cfg, i) => {
      if (!r.cars[i]) return;
      const isZ = cfg.direction === "down" || cfg.direction === "up";
      if (isZ) {
        const minZ = cfg.direction === "down" ? r.roadMinZ : r.roadMinZ2;
        const maxZ = cfg.direction === "down" ? r.roadMaxZ : r.roadMaxZ2;
        r.cars[i].posZ =
          cfg.direction === "down"
            ? minZ + cfg.startFraction * (maxZ - minZ)
            : maxZ - cfg.startFraction * (maxZ - minZ);
        r.cars[i].laneX = laneXFor(r, cfg);
      } else {
        const minX = cfg.direction === 1 ? r.roadMinX : r.roadMinX2;
        const maxX = cfg.direction === 1 ? r.roadMaxX : r.roadMaxX2;
        r.cars[i].posX =
          cfg.direction === 1
            ? minX + cfg.startFraction * (maxX - minX)
            : maxX - cfg.startFraction * (maxX - minX);
        r.cars[i].laneZ = laneZFor(r, cfg);
      }
      r.cars[i].desiredSpeed = cfg.desiredSpeed * r.routeScale;
      r.cars[i].currentSpeed = r.cars[i].desiredSpeed;
      placeCarModel(r.cars[i]);
    });
    setPlaying(false);
    setTimelineProgress(0);
    setElapsedDisplay("0:00");
    setTrafficPhaseDisplay("horizontal");
    setIsYellowPhase(false);
    setPhaseTimerDisplay(BASE_GREEN_DURATION);
    setPhaseDurationDisplay(BASE_GREEN_DURATION);
  }, []);

  const handleScrub = useCallback((val: number) => {
    const r = sceneRef.current;
    if (!r) return;
    r.elapsed = val * r.duration;
    r.timelineProgress = val;
    setTimelineProgress(val);
    setElapsedDisplay(fmtTime(r.elapsed));
  }, []);

  const handleEnv = useCallback((key: EnvKey) => {
    setEnvState(key);
    const s = sceneRef.current;
    if (!s) return;
    s.scene.background = new THREE.Color(ENV_CONFIG[key].bg);
    s.keyLight.intensity = ENV_CONFIG[key].key;
    s.ambientLight.intensity = ENV_CONFIG[key].ambient;
  }, []);

  const handleView = useCallback((key: ViewKey) => {
    setActiveView(key);
    const s = sceneRef.current;
    if (!s) return;
    animateCameraTo(
      s.camera,
      s.controls,
      VIEW_PRESETS[key].pos,
      VIEW_PRESETS[key].target,
    );
  }, []);

  const handleSnap = useCallback((face: string) => {
    const s = sceneRef.current;
    if (!s) return;
    const p = VIEW_PRESETS[`${face}_snap`] ?? VIEW_PRESETS.perspective;
    animateCameraTo(s.camera, s.controls, p.pos, p.target);
  }, []);

  const handleTool = useCallback(
    (key: ToolKey) => {
      setActiveTool(key);
      const s = sceneRef.current;
      if (!s) return;
      if (key === "orbit") {
        s.controls.enableRotate = true;
        s.controls.enablePan = false;
      } else if (key === "pan") {
        s.controls.enableRotate = false;
        s.controls.enablePan = true;
      } else if (key === "fit") {
        const box = new THREE.Box3();
        s.models.forEach((m) => box.expandByObject(m));
        const c = box.getCenter(new THREE.Vector3());
        const sz = box.getSize(new THREE.Vector3());
        const d = Math.max(sz.x, sz.y, sz.z) * 2;
        animateCameraTo(
          s.camera,
          s.controls,
          [c.x + d, c.y + d * 0.75, c.z + d],
          [c.x, c.y, c.z],
        );
        setTimeout(() => setActiveTool("orbit"), 650);
      } else if (key === "wire") {
        const nw = !wireframe;
        setWireframe(nw);
        s.models.forEach((m) =>
          m.traverse((child) => {
            if ((child as THREE.Mesh).isMesh) {
              const mat = (child as THREE.Mesh).material;
              (Array.isArray(mat) ? mat : [mat]).forEach(
                (mt) => ((mt as THREE.MeshStandardMaterial).wireframe = nw),
              );
            }
          }),
        );
      }
    },
    [wireframe],
  );

  const handleSun = useCallback((v: number) => {
    setSunVal(v);
    if (sceneRef.current) sceneRef.current.keyLight.intensity = (v / 100) * 2;
  }, []);
  const handleAmb = useCallback((v: number) => {
    setAmbVal(v);
    if (sceneRef.current) sceneRef.current.ambientLight.intensity = v / 100;
  }, []);
  const handleZoom = useCallback((dir: "in" | "out") => {
    const s = sceneRef.current;
    if (!s) return;
    s.camera.zoom = Math.max(
      0.1,
      Math.min(20, s.camera.zoom * (dir === "in" ? 1.2 : 0.8)),
    );
    s.camera.updateProjectionMatrix();
  }, []);
  const handleShot = useCallback(() => {
    const s = sceneRef.current;
    if (!s) return;
    s.renderer.render(s.scene, s.camera);
    const a = document.createElement("a");
    a.download = "street_scene.png";
    a.href = s.renderer.domElement.toDataURL("image/png");
    a.click();
  }, []);

  // ── Derived data ────────────────────────────────────────────────────────────
  const allCars = sceneRef.current?.cars ?? [];
  const lane1 = allCars.filter((c) => c.direction === 1);
  const lane2 = allCars.filter((c) => c.direction === -1);
  const lane3 = allCars.filter((c) => c.direction === "down");
  const lane4 = allCars.filter((c) => c.direction === "up");
  const hPhase = trafficPhaseDisplay === "horizontal";

  // Determine light color for sidebar indicators
  const hLightColor = isYellowPhase
    ? trafficPhaseDisplay === "horizontal"
      ? T.yellow
      : T.red
    : hPhase
      ? T.green
      : T.red;
  const vLightColor = isYellowPhase
    ? trafficPhaseDisplay === "vertical"
      ? T.yellow
      : T.red
    : !hPhase
      ? T.green
      : T.red;

  const panel: React.CSSProperties = {
    borderBottom: `1px solid ${T.border}`,
    padding: "10px 12px",
  };

  const toolBtnStyle = (active: boolean): React.CSSProperties => ({
    padding: "4px 11px",
    borderRadius: 4,
    border: "none",
    cursor: "pointer",
    background: active ? T.accent : "transparent",
    color: active ? "#fff" : T.textSec,
    fontSize: 11,
    fontFamily: "inherit",
    display: "flex",
    alignItems: "center",
    gap: 5,
    transition: "all 0.12s",
  });

  const viewToggleBtn = (active: boolean): React.CSSProperties => ({
    padding: "4px 10px",
    borderRadius: 4,
    border: "none",
    cursor: "pointer",
    background: active ? T.accent : "transparent",
    color: active ? "#fff" : T.textSec,
    fontSize: 11,
    fontFamily: "inherit",
    fontWeight: 500,
    transition: "all 0.12s",
  });

  const envs: { key: EnvKey; label: string; a: string; b: string }[] = [
    { key: "day", label: "Day", a: "#87CEEB", b: "#4682B4" },
    { key: "night", label: "Night", a: "#141824", b: "#2a3150" },
    { key: "dusk", label: "Dusk", a: "#ff7043", b: "#7e3f8f" },
    { key: "overcast", label: "Overcast", a: "#78909c", b: "#455a64" },
  ];

  const laneColors = [
    { color: "#4a9eff", label: "X →", cars: lane1 },
    { color: T.orange, label: "X ←", cars: lane2 },
    { color: T.green, label: "Z ↓", cars: lane3 },
    { color: T.purple, label: "Z ↑", cars: lane4 },
  ];

  // Phase display label (including yellow)
  const phaseLabel = isYellowPhase
    ? "🟡 Yellow"
    : hPhase
      ? "Roads 1 & 2 (X)"
      : "Roads 3 & 4 (Z)";
  const phaseLabelColor = isYellowPhase ? T.yellow : T.green;
  const timerColor = isYellowPhase
    ? T.yellow
    : phaseTimerDisplay <= 3
      ? T.yellow
      : T.green;
  const cctvPanels: {
    key: CctvCameraKey;
    label: string;
  }[] = [
    { key: "road_1_camera", label: "cam1" },
    { key: "road_2_camera", label: "cam2" },
    { key: "road_3_camera", label: "cam3" },
    { key: "road_4_camera", label: "cam4" },
  ];

  return (
    <div
      style={{
        width: "100vw",
        height: "100vh",
        overflow: "hidden",
        position: "relative",
        background: T.bg,
        display: "flex",
        flexDirection: "column",
        fontFamily: "-apple-system, BlinkMacSystemFont, 'Inter', sans-serif",
      }}
    >
      {/* ── TOP TOOLBAR ─────────────────────────────────────────────────── */}
      <div
        style={{
          display: "none",
        }}
      ></div>

      {/* ── MAIN AREA ───────────────────────────────────────────────────── */}
      <div style={{ flex: 1, display: "flex", overflow: "hidden" }}>
        {/* ── LEFT SIDEBAR ──────────────────────────────────────────────── */}
        <div
          style={{
            display: "none",
          }}
        ></div>

        {/* ── CANVAS ────────────────────────────────────────────────────── */}
        <div style={{ flex: 1, position: "relative" }}>
          <div ref={mountRef} style={{ width: "100%", height: "100%" }} />

          <div
            style={{
              position: "absolute",
              right: 16,
              top: 16,
              bottom: 16,
              width: "min(22vw, 230px)",
              minWidth: 170,
              zIndex: 11,
              display: "grid",
              gridTemplateRows: "repeat(4, minmax(0, 1fr))",
              gap: 10,
              pointerEvents: "none",
            }}
          >
            {cctvPanels.map((panel) => (
              <div
                key={panel.key}
                style={{
                  position: "relative",
                  minWidth: 0,
                  minHeight: 0,
                  background: "#05070bcc",
                  border: "4px solid #050b10",
                  borderRadius: 2,
                  overflow: "hidden",
                  boxShadow: "0 8px 18px #0009",
                }}
              >
                <canvas
                  ref={(el) => {
                    cctvCanvasRefs.current[panel.key] = el;
                  }}
                  style={{
                    position: "absolute",
                    inset: 0,
                    width: "100%",
                    height: "100%",
                    display: "block",
                    pointerEvents: "none",
                  }}
                />
                <div
                  style={{
                    position: "absolute",
                    left: 10,
                    top: 8,
                    padding: "3px 8px",
                    borderRadius: 3,
                    background: "#000c",
                    color: "#fff",
                    fontSize: 13,
                    fontWeight: 700,
                    letterSpacing: 0,
                    lineHeight: 1,
                    pointerEvents: "none",
                  }}
                >
                  {panel.label}
                </div>
              </div>
            ))}
          </div>

          <div
            style={{
              position: "absolute",
              top: 14,
              left: "50%",
              transform: "translateX(-50%)",
              display: "flex",
              gap: 5,
              zIndex: 12,
            }}
          >
            <div
              style={{
                background: `${T.surface}cc`,
                border: `1px solid ${T.border}`,
                borderRadius: 5,
                padding: "5px 12px",
                fontSize: 12,
                color: T.textSec,
              }}
            >
              {activeView.charAt(0).toUpperCase() + activeView.slice(1)} ·{" "}
              {mode3D ? "3D" : "2D"}
            </div>
            {playing && (
              <div
                style={{
                  background: `${T.accent}22`,
                  border: `1px solid ${T.accent}44`,
                  borderRadius: 5,
                  padding: "3px 8px",
                  fontSize: 11,
                  color: T.blue,
                  display: "flex",
                  alignItems: "center",
                  gap: 5,
                }}
              >
                <span
                  style={{
                    width: 6,
                    height: 6,
                    borderRadius: "50%",
                    background: T.green,
                    boxShadow: `0 0 4px ${T.green}`,
                  }}
                />
                Playing
              </div>
            )}
            {/* Yellow phase badge */}
            {isYellowPhase && (
              <div
                style={{
                  background: `${T.yellow}22`,
                  border: `1px solid ${T.yellow}66`,
                  borderRadius: 5,
                  padding: "3px 8px",
                  fontSize: 11,
                  color: T.yellow,
                  display: "flex",
                  alignItems: "center",
                  gap: 5,
                }}
              >
                <span
                  style={{
                    width: 6,
                    height: 6,
                    borderRadius: "50%",
                    background: T.yellow,
                    boxShadow: `0 0 4px ${T.yellow}`,
                  }}
                />
                Yellow
              </div>
            )}
          </div>
          {/* navigate */}

          <div
            style={{
              position: "absolute",
              top: 14,
              left: "calc(50% + 92px)",
              zIndex: 12,
            }}
          >
            {/* Navigate */}

            <div
              style={{
                background: `${T.surface}cc`,
                border: `1px solid ${T.border}`,
                borderRadius: 5,
                padding: "3px 8px",
                fontSize: 11,
                color: T.textSec,
              }}
            >
              <div
                style={{
                  display: "grid",
                  gridTemplateColumns: "1fr 1fr",
                  gap: 4,
                }}
              >
                {(["perspective", "top"] as ViewKey[]).map((v) => (
                  <button
                    key={v}
                    onClick={() => handleView(v)}
                    style={{
                      padding: "5px 4px",
                      cursor: "pointer",
                      textAlign: "center",
                      borderRadius: 4,
                      fontSize: 10,
                      fontFamily: "inherit",
                      textTransform: "capitalize",
                      transition: "all 0.12s",
                      background: activeView === v ? `${T.accent}22` : T.bg,
                      border: `1px solid ${activeView === v ? T.accent + "66" : T.border}`,
                      color: activeView === v ? T.blue : T.textSec,
                      gridColumn: v === "isometric" ? "span 2" : undefined,
                    }}
                  >
                    {v}
                  </button>
                ))}
              </div>
              <div
                style={{
                  display: "flex",
                  flexWrap: "wrap",
                  gap: 4,
                  marginTop: 6,
                }}
              ></div>
            </div>
          </div>

          <div
            style={{
              position: "absolute",
              bottom: 10,
              left: 10,
              display: "flex",
              flexDirection: "column",
              gap: 6,
              alignItems: "flex-start",
            }}
          >
            {/* Mini-map */}
            <div
              style={{
                background: "#0d1117",
                border: "1px solid #21262d",
                borderRadius: 6,
                padding: 4,
              }}
            >
              <MapOverlay sceneRef={sceneRef} />
            </div>
            {/* Zoom buttons below map */}
            <div
              style={{ display: "flex", flexDirection: "column", gap: 4 }}
            ></div>
            {/* {(["in", "out"] as const).map((dir) => (
              <button
                key={dir}
                onClick={() => handleZoom(dir)}
                style={{
                  width: 28,
                  height: 28,
                  background: T.surface,
                  border: `1px solid ${T.border}`,
                  borderRadius: 5,
                  color: T.textSec,
                  fontSize: 16,
                  cursor: "pointer",
                  display: "flex",
                  alignItems: "center",
                  justifyContent: "center",
                }}
              >
                {dir === "in" ? "+" : "−"}
              </button>
            ))} */}
          </div>

          <div
            style={{
              position: "absolute",
              bottom: 16,
              left: "50%",
              transform: "translateX(-50%)",
              display: "flex",
              gap: 10,
              zIndex: 12,
            }}
          >
            {/* <Compass angle={compassAngle} /> */}
            {/* gusubizaramo animation */}
            <button
              onClick={handleReset}
              style={{
                width: 28,
                height: 28,
                borderRadius: 5,
                cursor: "pointer",
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                background: playing ? T.accent : T.bg,
                border: `1px solid ${T.border}`,
                color: playing ? "#fff" : T.textPri,
              }}
            >
              <Icons.Reset />
            </button>
            <button
              onClick={playing ? handlePause : handlePlay}
              style={{
                width: 34,
                height: 28,
                borderRadius: 5,
                cursor: "pointer",
                display: "flex",
                alignItems: "center",
                justifyContent: "center",
                background: playing ? T.accent : T.bg,
                border: `1px solid ${playing ? T.accent + "aa" : T.border}`,
                color: playing ? "#fff" : T.textPri,
                transition: "all 0.15s",
              }}
            >
              {playing ? <Icons.Pause /> : <Icons.Play />}
            </button>
          </div>
        </div>

        {/* ── RIGHT SIDEBAR ─────────────────────────────────────────────── */}
        <div
          style={{
            display: "none",
          }}
        ></div>
      </div>

      {/* ── TIMELINE ────────────────────────────────────────────────────── */}
      <div
        style={{
          display: "none",
        }}
      ></div>

      {/* ── STATUS BAR ──────────────────────────────────────────────────── */}
    </div>
  );
};

export default RoadScene;
