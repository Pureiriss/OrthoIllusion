/**
 * 应用入口与交互编排层。
 * 职责：
 * - 初始化渲染、逻辑与可视化系统；
 * - 实现关卡加载/重置、HUD 同步；
 * - 处理 Pointer 事件：点击行走、机关拖拽/把手点击、正交视角双轴拖拽；
 * - 维护磁吸阻尼状态与主循环中的动画收敛（机关吸附、方位角/俯仰角吸附、角色更新）；
 * - 第 3 关额外维护错位回廊状态机（点灯、蓝桥折叠/金桥升起、门锁解除）。
 * 所有业务判定均委托给 core 层，本文件不直接修改图或渲染数据以外的逻辑状态。
 */
import * as THREE from 'three';
import './style.css';
import { CharacterController } from './core/CharacterController';
import { GraphManager, normalizeAngleDeg } from './core/GraphManager';
import { IllusionDetector } from './core/IllusionDetector';
import { Corridor } from './core/Corridor';
import level3Json from './levels/level3.json';
import level1Json from './levels/level1.json';
import level2Json from './levels/level2.json';
import { DebugVisualizer } from './render/DebugVisualizer';
import {
  type BuiltLevel,
  type BuiltMechanism,
  LevelBuilder,
} from './render/LevelBuilder';
import { SceneManager } from './render/SceneManager';
import { SeamGlowVisualizer } from './render/SeamGlowVisualizer';
import type { CameraMode, IllusionDetectionMode, LevelData } from './types/level';

/** 区分“点击”与“拖拽”的位移阈值（像素） */
const CLICK_DRAG_THRESHOLD_PX = 6;
/** 拖拽旋转机关：每像素弧度（约 0.63°/px） */
const DRAG_RAD_PER_PIXEL = 0.011;
/** 拖拽旋转正交视角：每像素角度（度） */
const ORBIT_DEG_PER_PIXEL = 0.28;
/** 机关松手后吸附到 90° 倍数的角速度（rad/s） */
const SNAP_SPEED_RAD_PER_SEC = 10;
/** 标准等轴测方位角目标（度） */
const ISO_AZIMUTH_TARGET_DEG = 45;
/** 标准等轴测俯仰角目标（度）= arctan(1/√2) ≈ 35.264° */
const ISO_ELEVATION_TARGET_DEG = THREE.MathUtils.radToDeg(Math.atan(1 / Math.SQRT2));
/** 方位角磁吸三段参数：小于 2.2° 直接吸附，2.2°~4.0° 阻尼过渡，松手 5.5° 内归位 */
const AZIMUTH_DRAG_MAGNET_DEG = 2.2;
const AZIMUTH_SHOULDER_DEG = 4.0;
const AZIMUTH_RELEASE_SNAP_DEG = 5.5;
/** 方位角松手吸附角速度（度/秒） */
const AZIMUTH_SNAP_SPEED_DEG_PER_SEC = 28;

/**
 * 计算从 fromDeg 到 toDeg 的最短有符号角差，结果范围 (-180, 180]。
 * 用于处理 0°/360° 环绕。
 */
function shortestAngleDeltaDeg(fromDeg: number, toDeg: number): number {
  return ((((toDeg - fromDeg) % 360) + 540) % 360) - 180;
}

/**
 * 在所有磁吸目标中找出距离 deg 最近的一个，
 * 返回目标角度、带符号差值（target - deg 的最短角）及绝对差值。
 */
function findNearestMagneticTarget(
  deg: number,
  targets: ReadonlyArray<number>
): { target: number; delta: number; absDelta: number } {
  let bestTarget = targets[0] ?? ISO_AZIMUTH_TARGET_DEG;
  let bestDelta = shortestAngleDeltaDeg(bestTarget, deg);
  let bestAbs = Math.abs(bestDelta);

  for (let i = 1; i < targets.length; i++) {
    const t = targets[i];
    const d = shortestAngleDeltaDeg(t, deg);
    const ad = Math.abs(d);
    if (ad < bestAbs) {
      bestTarget = t;
      bestDelta = d;
      bestAbs = ad;
    }
  }

  return { target: bestTarget, delta: bestDelta, absDelta: bestAbs };
}

/**
 * 对水平旋转拖拽施加磁吸阻尼（三段式）：
 * - |Δ| <= 2.2°：直接锁到目标角；
 * - 2.2° < |Δ| < 4.0°：按比例从目标角平滑过渡回原始角度（肩部阻尼）；
 * - |Δ| >= 4.0°：不做任何修改。
 * 返回值可直接传给 SceneManager.setOrthoAzimuthDeg。
 */
function applyAzimuthMagneticDetent(
  rawDeg: number,
  targets: ReadonlyArray<number>
): number {
  const { target, delta, absDelta } = findNearestMagneticTarget(rawDeg, targets);
  if (absDelta <= AZIMUTH_DRAG_MAGNET_DEG) {
    return target;
  }
  if (absDelta < AZIMUTH_SHOULDER_DEG) {
    const t =
      (absDelta - AZIMUTH_DRAG_MAGNET_DEG) /
      (AZIMUTH_SHOULDER_DEG - AZIMUTH_DRAG_MAGNET_DEG);
    return target + delta * t;
  }
  return rawDeg;
}

/** 内置关卡列表：索引即 HUD 标签顺序 */
const LEVELS: LevelData[] = [level1Json as LevelData, level2Json as LevelData, level3Json as LevelData];

/** 创建点击行走目标提示环（水平放置，默认隐藏） */
function createTargetRing(): THREE.Mesh {
  const geometry = new THREE.RingGeometry(0.24, 0.32, 24);
  geometry.rotateX(-Math.PI / 2);
  const material = new THREE.MeshBasicMaterial({
    color: 0x3d6b89,
    transparent: true,
    opacity: 0.85,
  });
  const ring = new THREE.Mesh(geometry, material);
  ring.visible = false;
  ring.renderOrder = 5;
  return ring;
}

/** 单个机关在前端的动画状态：渲染角度、吸附目标 */
interface MechanismAnimState {
  built: BuiltMechanism;
  /** 当前渲染角度（弧度），拖动时实时修改 */
  currentAngleRad: number;
  /** 松手后的吸附目标角度（弧度）；null 表示静止/拖动中 */
  snapTargetRad: number | null;
}

/** 机关拖拽时，使用 3D 平面极角追踪所需的最小杠杆半径（世界单位） */
const MIN_PLANE_DRAG_RADIUS = 0.35;
/** 拖动经过转轴正上方时的最小半径保护阈值，避免角度突变 */
const MIN_ACTIVE_PLANE_RADIUS = 0.2;
/** 射线与旋转平面法线的最小点积阈值，近似侧视时退回水平拖拽 */
const MIN_PLANE_NORMAL_DOT = 0.15;

/** 返回机关旋转轴对应的世界空间单位向量 */
function getAxisVector(axis: 'x' | 'y' | 'z'): THREE.Vector3 {
  if (axis === 'x') return new THREE.Vector3(1, 0, 0);
  if (axis === 'z') return new THREE.Vector3(0, 0, 1);
  return new THREE.Vector3(0, 1, 0);
}

/** 将向量投影到与 axis 垂直的平面上（原地修改 out） */
function projectPerpToAxis(
  v: THREE.Vector3,
  axis: THREE.Vector3,
  out: THREE.Vector3
): THREE.Vector3 {
  const parallel = v.dot(axis);
  return out.copy(v).addScaledVector(axis, -parallel);
}

/** 计算从 v0 到 v1 绕单位轴 axis 的右手定则有符号夹角（弧度） */
function signedAngleAroundAxis(
  v0: THREE.Vector3,
  v1: THREE.Vector3,
  axis: THREE.Vector3,
  scratchCross: THREE.Vector3
): number {
  scratchCross.crossVectors(v0, v1);
  return Math.atan2(scratchCross.dot(axis), v0.dot(v1));
}

/** 统一的指针拖拽状态：机关旋转或水平单轴视角旋转二选一 */
interface DragState {
  kind: 'mechanism' | 'ortho-azimuth';
  mechanismId?: string;
  /** 按下位置，用于判断是否越过拖拽阈值 */
  startX: number;
  startY: number;
  /** 上一次 move 的 X，用于计算增量 */
  lastX: number;
  lastY?: number;
  /** 当前拖拽中未经磁吸的方位角（度） */
  rawAzimuthDeg?: number;
  /** 当前拖拽中未经磁吸的俯仰角（度） */
  rawElevationDeg?: number;
  /** 是否命中机关轮轴把手：未拖动时抬起等同于 +90° 按钮 */
  isHandleHit: boolean;
  /** 是否已超过拖拽阈值并真正开始旋转 */
  activatedRotation: boolean;
  /** 机关拖拽模式：plane 为绕 pivot 平面跟随指针，linear 为把手/轴心水平拖拽 */
  mechDragMode?: 'plane' | 'linear';
  /** 机关旋转轴（单位向量） */
  mechAxisVec?: THREE.Vector3;
  /** 穿过按下点的旋转平面（plane 模式使用） */
  mechPlane?: THREE.Plane;
  /** 旋转中心（世界坐标） */
  mechPivot?: THREE.Vector3;
  /** 上一次指针在旋转平面上相对 pivot 的径向向量 */
  lastPlaneVec?: THREE.Vector3;
}

/** 获取必需 DOM 元素；缺失时立即抛错，避免后续空引用 */
function getEl<T extends HTMLElement>(id: string): T {
  const el = document.getElementById(id);
  if (!el) {
    throw new Error(`缺少必需的 DOM 元素: #${id}`);
  }
  return el as T;
}

/** 应用启动：绑定 HUD、构建场景与逻辑系统、注册交互与主循环 */
function bootstrap(): void {
  const container = getEl<HTMLElement>('canvas-container');
  const levelSwitcher = getEl<HTMLElement>('level-switcher');
  const levelTitle = getEl<HTMLElement>('level-title');
  const levelHint = getEl<HTMLElement>('level-hint');
  const illusionStatus = getEl<HTMLElement>('illusion-status');
  const mechBtnGroup = getEl<HTMLElement>('mech-btn-group');

  const resetLevelBtn = getEl<HTMLButtonElement>('btn-reset-level');
  const toggleCameraBtn = getEl<HTMLButtonElement>('btn-toggle-camera');
  const cameraLabel = getEl<HTMLElement>('camera-btn-label');
  const cameraDot = getEl<HTMLElement>('camera-dot');
  const cameraHint = getEl<HTMLElement>('camera-hint');
  const toggleDebugBtn = getEl<HTMLButtonElement>('btn-toggle-debug');
  const debugLabel = getEl<HTMLElement>('debug-btn-label');
  const debugDot = getEl<HTMLElement>('debug-dot');
  const toggleDetectorBtn = getEl<HTMLButtonElement>('btn-toggle-detector');
  const detectorLabel = getEl<HTMLElement>('detector-btn-label');

  const toggleExpOrbitBtn = getEl<HTMLButtonElement>('btn-toggle-exp-orbit');
  const expOrbitDot = getEl<HTMLElement>('exp-orbit-dot');
  const expOrbitLabel = getEl<HTMLElement>('exp-orbit-label');
  const expOrbitPanel = getEl<HTMLElement>('exp-orbit-panel');
  const azimuthSlider = getEl<HTMLInputElement>('azimuth-slider');
  const azimuthValue = getEl<HTMLElement>('azimuth-value');
  const resetAzimuthBtn = getEl<HTMLButtonElement>('btn-reset-azimuth');

  const pitchPanel = getEl<HTMLElement>('pitch-panel');
  const pitchSlider = getEl<HTMLInputElement>('pitch-slider');
  const pitchValue = getEl<HTMLElement>('pitch-value');
  const goalBanner = getEl<HTMLElement>('goal-banner');
  const goalText = getEl<HTMLElement>('goal-text');
  const goalReplayBtn = getEl<HTMLButtonElement>('btn-goal-replay');
  const goalNextBtn = getEl<HTMLButtonElement>('btn-goal-next');

  // ===== 核心系统实例（渲染 / 逻辑 / 判定 / 可视化）=====
  const sceneManager = new SceneManager(container);
  const levelBuilder = new LevelBuilder();
  const graphManager = new GraphManager();
  const illusionDetector = new IllusionDetector({
    mode: 'rule',
    rules: [],
    orthoCamera: sceneManager.orthoCamera,
  });
  const debugVisualizer = new DebugVisualizer();
  sceneManager.scene.add(debugVisualizer.root);

  const seamGlowVisualizer = new SeamGlowVisualizer();
  sceneManager.scene.add(seamGlowVisualizer.root);

  const targetRing = createTargetRing();
  sceneManager.scene.add(targetRing);

  // ===== 当前关卡运行时状态 =====
  let currentLevelIndex = 0;
  let currentLevel: LevelData = LEVELS[0];
  let builtLevel: BuiltLevel | null = null;
  let characterController: CharacterController | null = null;
  let pickableMeshes: THREE.Mesh[] = [];
  const mechStates = new Map<string, MechanismAnimState>();

  /** 第 3 关错位回廊状态机；其他关卡为 null */
  let corridor: Corridor | null = null;
  /** 正交拖拽轴模式：默认双轴自由拖动，第 3 关可用 Tab 在双轴/横向/纵向间切换 */
  let orbitAxis: 'both' | 'horizontal' | 'vertical' = 'both';
  /** 俯仰角松手吸附目标（度）；null 表示无需吸附 */
  let pitchSnap: number | null = null;
  let hasReachedGoal = false;
  /** 水平单轴旋转实验是否开启（第 2 关默认开启，也可手动切换） */
  let experimentalOrbitEnabled = false;
  /** 方位角松手吸附目标（度）；null 表示无需吸附 */
  let azimuthSnapTargetDeg: number | null = null;
  let dragState: DragState | null = null;
  /** 普通点击的按下位置，用于判断点击位移是否超过阈值 */
  let plainPointerDownPos: { x: number; y: number } | null = null;

  /** 根据当前相机模式与实验开关刷新右上角相机提示文案 */
  const updateCameraHint = (): void => {
    const mode = sceneManager.getCameraMode();
    if (mode === 'perspective') {
      cameraHint.textContent =
        '当前：自由透视上帝视角（左键旋转 / 右键平移 / 滚轮缩放）';
      return;
    }
    if (corridor) {
      const az = shortestAngleDeltaDeg(sceneManager.getOrthoAzimuthDeg(), getMagneticTargets()[0]);
      const pitch = targets(true)[0] - sceneManager.getElevationDeg();
      const turned = graphManager.getMechanismAngleDeg(corridor.activeBridge) % 180 === 90;
      cameraHint.textContent = corridor.open ? '已通关 · 可切换透视视角' :
        corridor.shifting ? '高台正在重构…' :
        corridor.returned ? '沿低层回廊走向红色圆环' :
        !turned ? (corridor.lit ? '旋转金桥，让它接上灯座一侧' : '先将蓝桥转到起点前方') :
        corridor.inbound ? '沿金桥返回门后' :
        corridor.outbound ? '点击金色灯座，点亮高台' :
        Math.abs(az) > 0.05 ? (az > 0 ? '横向向左拖，增大方位角' : '横向向右拖，减小方位角') :
        Math.abs(pitch) > 0.05 ? (pitch > 0 ? '纵向向下拖，抬高视角' : '纵向向上拖，降低视角') :
        '检查桥头与平台是否对齐';
      return;
    }
    if (experimentalOrbitEnabled) {
      const az = sceneManager.getOrthoAzimuthDeg().toFixed(1);
      const el = sceneManager.getElevationDeg().toFixed(1);
      cameraHint.textContent = `当前：双轴正交实验（方位 ${az}° / 俯仰 ${el}° · 拖动空白处或滑块旋转）`;
    } else {
      cameraHint.textContent = '当前：正交等轴测视角（方位 45° / 俯仰 35.264°）';
    }
  };

  /** 同步相机切换按钮文案、状态点颜色与相机提示 */
  const syncCameraHud = (mode: CameraMode): void => {
    if (mode === 'orthographic') {
      cameraLabel.textContent = '切换至：自由透视上帝视角';
      cameraDot.classList.remove('is-perspective');
    } else {
      cameraLabel.textContent = '切换至：正交游玩视角';
      cameraDot.classList.add('is-perspective');
    }
    updateCameraHint();
  };

  /** 同步调试视图按钮文案与状态点 */
  const syncDebugHud = (visible: boolean): void => {
    debugLabel.textContent = visible ? '调试视图 (D)：开' : '调试视图 (D)：关';
    debugDot.classList.toggle('is-debug-on', visible);
    debugDot.classList.toggle('is-debug-off', !visible);
  };

  /** 同步判定模式按钮文案：模式 A（规则）/ 模式 B（NDC 投影） */
  const syncDetectorHud = (mode: IllusionDetectionMode): void => {
    detectorLabel.textContent =
      mode === 'rule' ? '判定：模式A(规则)' : '判定：模式B(NDC投影)';
  };

  /** 当前关卡的水平视角磁吸目标；第 3 关点灯后切换为回程方位角 */
  const getMagneticTargets = (): number[] =>
    corridor?.lit ? [corridor.returnAzimuth] :
    currentLevel.magneticAzimuths && currentLevel.magneticAzimuths.length > 0
      ? currentLevel.magneticAzimuths
      : [ISO_AZIMUTH_TARGET_DEG];

  const getOrbitCursor = (): string =>
    orbitAxis === 'vertical'
      ? 'ns-resize'
      : orbitAxis === 'horizontal'
        ? 'ew-resize'
        : 'move';

  /**
   * 同步实验旋转 HUD：
   * 开关文案/状态点、方位/俯仰面板显隐、滑块位置、角度数值及“已磁吸”标记；
   * 第 3 关用同一按钮在双轴/横向/纵向拖拽模式间切换。
   */
  const syncExpOrbitHud = (): void => {
    expOrbitLabel.textContent = experimentalOrbitEnabled
      ? '双轴旋转视角 (实验)：开'
      : '双轴旋转视角 (实验)：关';
    const perspective = sceneManager.getCameraMode() === 'perspective';
    toggleExpOrbitBtn.disabled = !!corridor && perspective;
    if (corridor) {
      const axisLabel =
        orbitAxis === 'both'
          ? '双轴 ✛'
          : orbitAxis === 'vertical'
            ? '纵向 ↕'
            : '横向 ↔';
      expOrbitLabel.textContent = `${axisLabel} · 切换旋转轴 (Tab)`;
    }
    pitchPanel.classList.toggle('is-hidden', !experimentalOrbitEnabled || perspective);
    const pitch = sceneManager.getElevationDeg();
    pitchSlider.value = String(pitch);
    const snapped = targets(true).some(t => Math.abs(t - pitch) < 0.05);
    pitchValue.textContent = pitch.toFixed(3) + '°' + (snapped ? ' (已磁吸)' : '');
    expOrbitDot.classList.toggle('is-debug-on', experimentalOrbitEnabled);
    expOrbitDot.classList.toggle('is-debug-off', !experimentalOrbitEnabled);
    expOrbitPanel.classList.toggle('is-hidden', !experimentalOrbitEnabled || perspective);

    const az = sceneManager.getOrthoAzimuthDeg();
    azimuthSlider.value = String(az);
    const nearest = findNearestMagneticTarget(az, getMagneticTargets());
    const formatted = Number(az.toFixed(2)).toString();
    azimuthValue.textContent =
      nearest.absDelta < 0.05 ? `${formatted}° (已磁吸)` : `${formatted}°`;
    updateCameraHint();
  };

  /**
   * 刷新左上角状态胶囊。
   * customWarning 优先显示（如禁止旋转提示）；
   * 其次显示通关提示；否则显示各机关当前角度/旋转中状态及错位通道连通数量。
   */
  const updateStatusBanner = (customWarning?: string): void => {
    if (customWarning) {
      illusionStatus.textContent = customWarning;
      illusionStatus.classList.remove('is-connected', 'is-goal');
      return;
    }

    if (hasReachedGoal) {
      illusionStatus.textContent =
        '已抵达终点！可切换“自由透视上帝视角”查看跨空间的 3D 错位路径';
      illusionStatus.classList.remove('is-connected');
      illusionStatus.classList.add('is-goal');
      return;
    }

    const mechSummary = Array.from(mechStates.entries())
      .filter(([id]) => !corridor || id === corridor.activeBridge)
      .map(([id, st]) => {
        const name = st.built.def.name ?? id;
        const settled = graphManager.isMechanismSettled(id);
        const deg = normalizeAngleDeg(graphManager.getMechanismAngleDeg(id));
        return settled ? `${name} ${deg}°` : `${name} 旋转中`;
      })
      .join(' · ');

    const allSettled = Array.from(mechStates.keys()).every((id) =>
      graphManager.isMechanismSettled(id)
    );
    const illusionCount = graphManager.getIllusionEdgePairs().length;

    illusionStatus.classList.remove('is-goal');
    if (corridor?.shifting) {
      illusionStatus.textContent = corridor.status;
    } else if (corridor && graphManager.isMechanismSettled(corridor.activeBridge)) {
      illusionStatus.textContent = mechSummary + ' · ' + corridor.status;
      illusionStatus.classList.toggle('is-connected', corridor.outbound || corridor.inbound);
    } else if (!allSettled) {
      illusionStatus.textContent = `${mechSummary} · 松手自动吸附至最近 90°`;
      illusionStatus.classList.remove('is-connected');
    } else if (illusionCount > 0) {
      illusionStatus.textContent = `${mechSummary} · 已连通 ${illusionCount} 处错位通道`;
      illusionStatus.classList.add('is-connected');
    } else {
      illusionStatus.textContent = `${mechSummary} · 错位通道未连通`;
      illusionStatus.classList.remove('is-connected');
    }
  };

  /**
   * 统一刷新管线：检测错位边 -> 第 3 关按阶段过滤 -> 写入图 -> 重建调试视图 -> 同步接缝发光 -> 更新状态栏。
   * 任何影响机关角度/摄像机方位/关卡数据的操作都应调用本函数。
   */
  const refreshGraphAndIllusions = (): void => {
    const links = illusionDetector.detect(graphManager);
    graphManager.setIllusionEdges(corridor ? corridor.filter(graphManager, links) : links);
    updateCameraHint();
    debugVisualizer.rebuild(graphManager);
    seamGlowVisualizer.syncEdges(
      graphManager.getIllusionEdgePairs(),
      sceneManager.getOrthographicViewDirection()
    );
    updateStatusBanner();
  };

  /**
   * 判断机关当前是否禁止旋转：
   * 角色正在移动、角色当前站在该机关的节点上，或第 3 关处于过场/非当前可操作桥时返回 true。
   */
  const isMechanismBlocked = (mechanismId: string): boolean => {
    if (corridor && (corridor.shifting || corridor.activeBridge !== mechanismId)) return true;
    if (!characterController) return false;
    if (characterController.isMoving()) return true;
    const currentNode = graphManager.getNode(
      characterController.getCurrentNodeId()
    );
    return currentNode?.mechanismId === mechanismId;
  };

  /**
   * 以 90° 为步长旋转机关（按钮/把手点击）。
   * - 已被阻塞时仅提示不旋转；
   * - 目标角基于“当前吸附目标或当前角”取最近 90° 倍数再加步长；
   * - 立即标记机关未吸附并清空旧错位边，动画完成后由主循环提交逻辑状态。
   */
  const rotateMechanismByStep = (mechanismId: string, stepDeg = 90): void => {
    const state = mechStates.get(mechanismId);
    if (!state) return;

    if (isMechanismBlocked(mechanismId)) {
      updateStatusBanner(
        '角色正在移动或位于该机关上，请先走回静态平台再旋转'
      );
      return;
    }

    const baseRad = state.snapTargetRad ?? state.currentAngleRad;
    const nearestSnappedRad =
      Math.round(baseRad / (Math.PI / 2)) * (Math.PI / 2);
    state.snapTargetRad =
      nearestSnappedRad + THREE.MathUtils.degToRad(stepDeg);
    targetRing.visible = false;
    graphManager.setMechanismState(mechanismId, 0, false);
    refreshGraphAndIllusions();
  };

  /** 按内置关卡数据重建左上角关卡标签页，当前关高亮 */
  const rebuildLevelTabs = (): void => {
    levelSwitcher.innerHTML = '';
    LEVELS.forEach((lvl, idx) => {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = `level-tab${idx === currentLevelIndex ? ' is-active' : ''}`;
      btn.textContent = `第 ${idx + 1} 关`;
      btn.title = lvl.name;
      btn.addEventListener('click', () => {
        if (idx !== currentLevelIndex) {
          loadLevel(idx);
        }
      });
      levelSwitcher.appendChild(btn);
    });
  };

  /** 为当前关卡的每个机关生成“旋转 +90°”按钮 */
  const rebuildMechanismButtons = (): void => {
    mechBtnGroup.innerHTML = '';
    for (const [id, state] of mechStates.entries()) {
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'hud-btn';
      if (corridor && (corridor.activeBridge !== id || corridor.shifting)) {
        btn.disabled = true;
        btn.textContent = state.built.def.name + (id === 'bridge' ? ' · 已收起' : corridor.shifting ? ' · 升起中' : ' · 点灯解锁');
        mechBtnGroup.appendChild(btn);
        continue;
      }
      btn.textContent = `↻ 旋转${state.built.def.name ?? id} (+90°)`;
      btn.addEventListener('click', () => {
        rotateMechanismByStep(id, 90);
        if (corridor) domElem.focus();
      });
      mechBtnGroup.appendChild(btn);
    }
  };

  // 过场期间，两座桥都不参与寻路，动画落位后再同步整数网格。
  // foldStart 记录蓝桥开始折叠时的角度，保证动画从当前姿态连续收起。
  let foldStart = 0;
  /** 金灯点亮瞬间触发：收起蓝桥、复位拖拽轴并刷新 HUD/错位边 */
  const startShift = () => {
    if (!corridor) return;
    foldStart = mechStates.get('bridge')!.currentAngleRad;
    graphManager.setMechanismState('bridge', 0, false);
    orbitAxis = 'both';
    targetRing.visible = false;
    levelHint.textContent = '来路已断。金桥升起后，转动它接上高台，再从新的方向找回门后的路。';
    rebuildMechanismButtons();
    syncExpOrbitHud();
    refreshGraphAndIllusions();
  };

  /** 每帧推进第 3 关过场：蓝桥折叠 90°，金桥从地下升起 3 格，结束后提交逻辑状态 */
  const updateShift = (dt: number) => {
    if (!corridor?.shifting) return;
    const { fold, lift } = corridor.advance(dt);
    const blue = mechStates.get('bridge')!;
    const gold = mechStates.get('return')!;
    blue.currentAngleRad = foldStart + fold * Math.PI / 2;
    blue.built.group.rotation.y = blue.currentAngleRad;
    gold.built.group.position.y = gold.built.def.pivot.y - 3 * (1 - lift);
    if (!corridor.shifting) {
      graphManager.setMechanismState('bridge', THREE.MathUtils.radToDeg(blue.currentAngleRad), true);
      graphManager.setMechanismState('return', 0, true);
      rebuildMechanismButtons();
      syncExpOrbitHud();
      refreshGraphAndIllusions();
    }
  };

  /** 隐藏底部通关浮窗 */
  const hideGoalBanner = (): void => {
    goalBanner.classList.add('is-hidden');
  };

  /** 显示通关浮窗：写入完成文案，非末关才显示“下一关”按钮 */
  const showGoalBanner = (): void => {
    goalText.textContent =
      currentLevel.completionText ?? `恭喜完成 ${currentLevel.name}！`;
    const hasNext = currentLevelIndex < LEVELS.length - 1;
    goalNextBtn.classList.toggle('is-hidden', !hasNext);
    goalBanner.classList.remove('is-hidden');
  };

  /**
   * 加载指定索引的关卡，完整流程：
   * 1. 重置状态并释放旧场景；
   * 2. 相机取景与判定模式（enableHorizontalOrbit -> 投影模式，否则规则模式）；
   * 3. 构建场景与节点图、加载规则、创建角色；
   * 4. 初始化机关动画状态与可拾取网格；
   * 5. 更新 HUD 并刷新错位边/发光。
   */
  const loadLevel = (index: number): void => {
    currentLevelIndex = index;
    currentLevel = LEVELS[index];
    // 第 3 关：创建错位回廊状态机，并锁定为实时投影判定（禁用模式切换按钮）
    corridor = currentLevel.corridor ? new Corridor(currentLevel.corridor) : null;
    orbitAxis = 'both';
    pitchSnap = null;
    toggleDetectorBtn.disabled = !!corridor;
    toggleDetectorBtn.title = corridor ? '错位回廊使用实时投影判定' : '';
    if (corridor) domElem.focus({ preventScroll: true });
    hasReachedGoal = false;
    azimuthSnapTargetDeg = null;
    dragState = null;
    plainPointerDownPos = null;
    targetRing.visible = false;
    hideGoalBanner();

    // 释放上一关场景资源
    if (builtLevel) {
      sceneManager.scene.remove(builtLevel.root);
      levelBuilder.disposeBuiltLevel(builtLevel);
      builtLevel = null;
    }

    // 相机取景：按关卡配置设置目标点与视锥高度，并复位等轴测方位
    sceneManager.setLevelFraming(
      currentLevel.cameraTarget ?? { x: 0, y: 0, z: 0 },
      currentLevel.orthoFrustumHeight ?? 11
    );
    sceneManager.resetIsometricCamera();

    // 判定模式：实验水平旋转关卡自动使用模式 B，其余使用模式 A
    experimentalOrbitEnabled = Boolean(currentLevel.enableHorizontalOrbit);
    if (experimentalOrbitEnabled) {
      sceneManager.setCameraMode('orthographic');
      illusionDetector.setMode('projection');
    } else {
      illusionDetector.setMode('rule');
    }
    syncCameraHud(sceneManager.getCameraMode());
    syncDetectorHud(illusionDetector.getMode());
    syncExpOrbitHud();

    // 构建渲染对象并加入场景
    builtLevel = levelBuilder.build(
      currentLevel,
      sceneManager.viewportResolution
    );
    sceneManager.scene.add(builtLevel.root);

    // 构建纯逻辑节点图并注入错位规则
    graphManager.buildFromLevel(currentLevel);
    illusionDetector.setRules(currentLevel.illusionRules ?? []);

    // 起点必须存在于已吸附节点索引中
    const startNode = graphManager.getNodeAtCoord(currentLevel.start);
    if (!startNode) {
      throw new Error(`关卡 ${currentLevel.id} 起点不在可行走节点图中`);
    }

    characterController = new CharacterController(startNode);
    characterController.setViewDirection(
      sceneManager.getOrthographicViewDirection()
    );
    // 每到达一个节点推进回廊状态；首次到达金灯时触发蓝桥收起、金桥升起的过场
    characterController.onStep = (from, node) => {
      if (!corridor || !builtLevel?.fixtures) return;
      const wasLit = corridor.lit;
      corridor.step(graphManager, from, node);
      if (!wasLit && corridor.lit) {
        startShift();
        const { beacon, halo } = builtLevel.fixtures;
        beacon.material.color.setHex(0xfff9ce);
        halo.material.color.setHex(0x39ffd4);
        // 点灯后晶石嵌入地面，避免与停在灯座上的角色穿插。
        beacon.scale.set(0.82, 0.14, 0.82);
        beacon.position.y = halo.position.y + 0.01;
      }
      updateCameraHint();
      updateStatusBanner();
    };
    // 整条路径走完时回调：到达终点则标记通关并弹出浮窗
    characterController.onArrive = (node) => {
      targetRing.visible = false;
      if (node.kind === 'goal') {
        // 第 3 关必须先完成回程接缝；首次到达终点时解除门锁并隐藏起点门框
        if (corridor && !corridor.open) {
          if (!corridor.returned || !builtLevel?.fixtures) return;
          corridor.open = true;
          builtLevel.fixtures.gate.visible = false;
          graphManager.openGate();
          refreshGraphAndIllusions();
        }
        hasReachedGoal = true;
        updateStatusBanner();
        showGoalBanner();
      }
    };

    // 初始化机关渲染/吸附状态
    mechStates.clear();
    for (const [id, built] of builtLevel.mechanisms.entries()) {
      const initialRad = THREE.MathUtils.degToRad(
        built.def.initialAngleDeg ?? 0
      );
      mechStates.set(id, {
        built,
        currentAngleRad: initialRad,
        snapTargetRad: null,
      });
    }

    // 第 3 关金桥初始沉在 pivot 下方 3 格且不参与寻路，点灯过场中再升起
    if (corridor) {
      const gold = mechStates.get('return')!;
      gold.built.group.position.y = gold.built.def.pivot.y - 3;
      graphManager.setMechanismState('return', 0, false);
    }
    // 可拾取对象 = 全部方块网格 + 机关交互网格（含轮轴把手，去重）
    // 第 3 关金灯晶石也参与拾取，点击灯身可沿路径走到灯座节点
    pickableMeshes = Array.from(builtLevel.blockMeshes.values());
    if (builtLevel.fixtures) pickableMeshes.push(builtLevel.fixtures.beacon);
    for (const builtMech of builtLevel.mechanisms.values()) {
      for (const mesh of builtMech.interactiveMeshes) {
        if (!pickableMeshes.includes(mesh)) {
          pickableMeshes.push(mesh);
        }
      }
    }

    levelTitle.textContent = currentLevel.name;
    levelHint.textContent = currentLevel.hint ?? currentLevel.description ?? '';

    rebuildLevelTabs();
    rebuildMechanismButtons();
    refreshGraphAndIllusions();
  };

  // 按钮与快捷键绑定
  resetLevelBtn.addEventListener('click', () => {
    loadLevel(currentLevelIndex);
  });

  goalReplayBtn.addEventListener('click', () => {
    loadLevel(currentLevelIndex);
  });

  goalNextBtn.addEventListener('click', () => {
    if (currentLevelIndex < LEVELS.length - 1) {
      loadLevel(currentLevelIndex + 1);
    }
  });

  toggleCameraBtn.addEventListener('click', () => {
    if (busy()) return;
    syncCameraHud(sceneManager.toggleCameraMode());
    syncExpOrbitHud();
  });

  toggleDebugBtn.addEventListener('click', () => {
    syncDebugHud(debugVisualizer.toggle());
  });

  toggleDetectorBtn.addEventListener('click', () => {
    if (busy() || corridor) return;
    const nextMode: IllusionDetectionMode =
      illusionDetector.getMode() === 'rule' ? 'projection' : 'rule';
    illusionDetector.setMode(nextMode);
    syncDetectorHud(nextMode);
    refreshGraphAndIllusions();
  });

  /** 忙碌状态：过场动画、角色移动、拖拽或视角松手吸附期间禁止新的交互 */
  const busy = () => !!corridor?.shifting || !!characterController?.isMoving() || !!dragState ||
    pitchSnap !== null || azimuthSnapTargetDeg !== null;

  /**
   * 一次更新正交方位角与/或俯仰角并联动全部依赖：
   * 相机位姿 -> 角色接缝视线 -> HUD -> 错位边与发光重新判定。
   */
  const applyAngles = (azDeg?: number, elDeg?: number): void => {
    if (azDeg !== undefined) sceneManager.setOrthoAzimuthDeg(azDeg);
    if (elDeg !== undefined) sceneManager.setElevationDeg(elDeg);
    characterController?.setViewDirection(
      sceneManager.getOrthographicViewDirection()
    );
    syncExpOrbitHud();
    refreshGraphAndIllusions();
  };

  const applyAngle = (deg: number, pitch = false): void => {
    if (pitch) applyAngles(undefined, deg);
    else applyAngles(deg, undefined);
  };

  // ===== 右上角按钮 / 滑块 / 键盘事件绑定 =====
  // 第 3 关通过同一按钮在双轴/横向/纵向拖拽轴锁间切换；其余关卡开关双轴正交实验视角并复位等轴测
  toggleExpOrbitBtn.addEventListener('click', () => {
    if (busy()) return;
    if (corridor) {
      if (sceneManager.getCameraMode() === 'orthographic') {
        orbitAxis =
          orbitAxis === 'both'
            ? 'horizontal'
            : orbitAxis === 'horizontal'
              ? 'vertical'
              : 'both';
      }
      syncExpOrbitHud();
      domElem.focus();
      return;
    }
    experimentalOrbitEnabled = !experimentalOrbitEnabled;
    if (experimentalOrbitEnabled) {
      orbitAxis = 'both';
      sceneManager.setCameraMode('orthographic');
      syncCameraHud('orthographic');
      illusionDetector.setMode('projection');
      syncDetectorHud('projection');
    } else {
      pitchSnap = azimuthSnapTargetDeg = null;
      orbitAxis = 'both';
      sceneManager.resetIsometricCamera();
      characterController?.setViewDirection(
        sceneManager.getOrthographicViewDirection()
      );
    }
    syncExpOrbitHud();
    refreshGraphAndIllusions();
  });

  /** 指定旋转轴的磁吸目标：第 3 关点灯后切换为回程角，未配置俯仰目标的关卡默认回吸至标准等轴测 35.264° */
  const targets = (pitch: boolean) =>
    pitch
      ? corridor?.lit
        ? [corridor.returnElevation]
        : currentLevel.magneticElevations && currentLevel.magneticElevations.length > 0
          ? currentLevel.magneticElevations
          : [ISO_ELEVATION_TARGET_DEG]
      : getMagneticTargets();

  /** 松手吸附：若当前角距离最近磁吸目标不超过 5.5° 且未重合，则安排主循环平滑收敛 */
  const releaseAxis = (pitch: boolean) => {
    const angle = pitch ? sceneManager.getElevationDeg() : sceneManager.getOrthoAzimuthDeg();
    const nearest = findNearestMagneticTarget(angle, targets(pitch));
    if (nearest.absDelta > AZIMUTH_RELEASE_SNAP_DEG || nearest.absDelta < 1e-6) return;
    if (pitch) pitchSnap = nearest.target;
    else azimuthSnapTargetDeg = nearest.target;
  };

  // 两轴滑块共享磁吸与松手吸附逻辑
  for (const slider of [azimuthSlider, pitchSlider]) {
    const pitch = slider === pitchSlider;
    slider.addEventListener('input', () => {
      if (corridor?.shifting || characterController?.isMoving() || dragState) return syncExpOrbitHud();
      if (pitch) pitchSnap = null;
      else azimuthSnapTargetDeg = null;
      applyAngle(applyAzimuthMagneticDetent(Number(slider.value), targets(pitch)), pitch);
    });
    slider.addEventListener('change', () => {
      if (!corridor?.shifting && !characterController?.isMoving()) releaseAxis(pitch);
    });
    slider.addEventListener('pointerup', () => {
      if (corridor) domElem.focus();
    });
  }

  resetAzimuthBtn.addEventListener('click', () => {
    if (corridor?.shifting || characterController?.isMoving() || dragState) return;
    pitchSnap = azimuthSnapTargetDeg = null;
    orbitAxis = 'both';
    sceneManager.resetIsometricCamera();
    applyAngles(ISO_AZIMUTH_TARGET_DEG, ISO_ELEVATION_TARGET_DEG);
    if (corridor) domElem.focus();
  });

  // 全局快捷键：D 切换调试视图，R 重置当前关卡；带修饰键的组合不拦截
  // 第 3 关画布聚焦时额外支持 Tab 切轴、Space 复位视角、Esc 退出焦点
  window.addEventListener('keydown', (event: KeyboardEvent) => {
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    if (event.target === domElem && corridor && sceneManager.getCameraMode() === 'orthographic') {
      if (event.key === 'Escape') domElem.blur();
      if ((event.key === 'Tab' && !event.shiftKey) || event.code === 'Space') {
        event.preventDefault();
        if (!event.repeat) (event.key === 'Tab' ? toggleExpOrbitBtn : resetAzimuthBtn).click();
        return;
      }
    }
    if (event.key === 'd' || event.key === 'D') {
      syncDebugHud(debugVisualizer.toggle());
    } else if (event.key === 'r' || event.key === 'R') {
      loadLevel(currentLevelIndex);
    }
  });

  // ===== 射线检测与点击行走 =====
  const raycaster = new THREE.Raycaster();
  const ndcPointer = new THREE.Vector2();
  const scratchHit = new THREE.Vector3();
  const scratchRadial = new THREE.Vector3();
  const scratchCross = new THREE.Vector3();
  const scratchCamUp = new THREE.Vector3();
  const domElem = sceneManager.renderer.domElement;
  domElem.tabIndex = 0;
  domElem.setAttribute('aria-label', '关卡画布，Tab切轴，空格复位，Esc退出');

  /** 根据客户端坐标更新 raycaster（使用当前活动相机） */
  const setRayFromClient = (clientX: number, clientY: number): void => {
    const rect = domElem.getBoundingClientRect();
    ndcPointer.x = ((clientX - rect.left) / rect.width) * 2 - 1;
    ndcPointer.y = -((clientY - rect.top) / rect.height) * 2 + 1;
    raycaster.setFromCamera(ndcPointer, sceneManager.getActiveCamera());
  };

  /** 返回最近的射线命中记录（含 Mesh 与世界坐标命中点） */
  const pickHit = (
    clientX: number,
    clientY: number
  ): THREE.Intersection | null => {
    setRayFromClient(clientX, clientY);
    const hits = raycaster.intersectObjects(pickableMeshes, false);
    return hits.length > 0 ? hits[0] : null;
  };

  /**
   * 将客户端坐标转成 NDC，用当前活动相机对可拾取网格求交，返回最近的 Mesh。
   * 透视/正交相机分别由 sceneManager.getActiveCamera() 提供。
   */
  const pickMesh = (clientX: number, clientY: number): THREE.Mesh | null => {
    const hit = pickHit(clientX, clientY);
    return hit ? (hit.object as THREE.Mesh) : null;
  };

  /**
   * 尝试让角色走向被点击的方块：
   * - 仅可行走且已吸附的节点有效；
   * - 正交模式允许错位边，透视模式仅走物理边；
   * - 若透视下仅靠错位边可达，给出切换视角提示；
   * - 成功则隐藏通关浮窗、显示目标环（距离 > 1 段时）并设置路径。
   */
  const tryWalkToMesh = (mesh: THREE.Mesh): void => {
    if (!characterController || !mesh.userData.walkable) return;
    const nodeId = mesh.userData.nodeId as string | undefined;
    if (!nodeId) return;

    const targetNode = graphManager.getNode(nodeId);
    if (!targetNode || !graphManager.isNodeSettled(targetNode)) return;

    // 过场/视角吸附期间禁止行走；第 3 关未点灯时门锁拦截直接点击终点
    if (busy() || (corridor && Array.from(mechStates.values()).some(m => m.snapTargetRad !== null))) return;
    if (corridor && !corridor.open && targetNode.kind === 'goal' && !corridor.lit) {
      updateStatusBanner('门已锁 · 请绕行至高台，先点亮金灯');
      return;
    }
    const originId = characterController.getNavigationOriginNodeId();
    const allowIllusion = sceneManager.getCameraMode() === 'orthographic';
    const path = graphManager.findPath(originId, targetNode.id, allowIllusion);
    if (!path || path.length === 0) {
      // 正交模式下不可达：第 3 关复用相机提示，第 2 关提示先走中台再调角
      if (allowIllusion) {
        updateStatusBanner(corridor ? '道路未通 · ' + cameraHint.textContent :
          currentLevelIndex === 1 ? '暂不可达 · 先在45°走到中台，再开启水平旋转并调至81.87°' : '暂不可达 · 请检查石桥与视角');
      }
      if (!allowIllusion && graphManager.findPath(originId, targetNode.id, true)) {
        updateStatusBanner(
          '透视调试视角下空间未对齐，请切回“正交游玩视角”跨越错位通道'
        );
      }
      return;
    }

    hasReachedGoal = corridor?.open ?? false;
    hideGoalBanner();
    updateStatusBanner();

    if (path.length > 1) {
      targetRing.position.set(
        targetNode.worldPos.x,
        targetNode.worldPos.y + 0.015,
        targetNode.worldPos.z
      );
      targetRing.visible = true;
    }

    // 即使直接点击灯座后方，也在触发机关时停步，丢弃旧布局的余下路径。
    if (corridor && !corridor.lit && currentLevel.corridor) {
      const lampId = graphManager.getNodeAtCoord(currentLevel.corridor.lamp)?.id;
      const stop = path.findIndex(step => step.node.id === lampId);
      if (stop >= 0) path.splice(stop + 1);
    }
    characterController.setPath(path);
  };

  /**
   * 指针按下：按优先级确定交互类型。
   * 1. 命中机关（方块或轮轴把手）-> 机关旋转拖拽（透视模式下临时暂停 OrbitControls）；
   * 2. 命中空白且实验水平旋转开启 -> 正交方位角拖拽；
   * 3. 其余 -> 记录普通点击位置，等待抬起时判定是否行走。
   */
  domElem.addEventListener('pointerdown', (event: PointerEvent) => {
    if (event.button !== 0 || event.isPrimary === false || busy()) return;
    // 第 3 关点击画布时先聚焦，以便接收 Tab/Space/Esc 快捷键
    if (corridor) domElem.focus();
    domElem.setPointerCapture(event.pointerId);

    const hit = pickHit(event.clientX, event.clientY);
    const hitMesh = hit ? (hit.object as THREE.Mesh) : null;
    const mechanismId = hitMesh?.userData.mechanismId as string | undefined;

    // 第 3 关只允许操作当前阶段的桥：未点灯锁蓝桥，点灯后锁金桥
    if (corridor && mechanismId && mechanismId !== corridor.activeBridge) {
      updateStatusBanner(corridor.lit ? '蓝桥已收起，请操作金桥' : '先点亮高台上的金灯');
      return;
    }
    if (hit && hitMesh && mechanismId) {
      const state = mechStates.get(mechanismId);
      const isHandleHit = Boolean(hitMesh.userData.isHandle);
      const axisVec = state ? getAxisVector(state.built.def.axis) : undefined;
      const pivotVec = state
        ? new THREE.Vector3(
            state.built.group.position.x,
            state.built.group.position.y,
            state.built.group.position.z
          )
        : undefined;

      let mechDragMode: 'plane' | 'linear' = 'linear';
      let mechPlane: THREE.Plane | undefined;
      let lastPlaneVec: THREE.Vector3 | undefined;

      if (state && axisVec && pivotVec && !isHandleHit) {
        const radial = projectPerpToAxis(
          hit.point.clone().sub(pivotVec),
          axisVec,
          new THREE.Vector3()
        );
        const normalDot = Math.abs(raycaster.ray.direction.dot(axisVec));
        if (
          radial.length() >= MIN_PLANE_DRAG_RADIUS &&
          normalDot >= MIN_PLANE_NORMAL_DOT
        ) {
          mechDragMode = 'plane';
          mechPlane = new THREE.Plane().setFromNormalAndCoplanarPoint(
            axisVec,
            hit.point
          );
          lastPlaneVec = radial;
        }
      }

      dragState = {
        kind: 'mechanism',
        mechanismId,
        startX: event.clientX,
        startY: event.clientY,
        lastX: event.clientX,
        isHandleHit,
        activatedRotation: false,
        mechDragMode,
        mechAxisVec: axisVec,
        mechPlane,
        mechPivot: pivotVec,
        lastPlaneVec,
      };
      sceneManager.setOrbitTemporarilyPaused(true);
      return;
    }

    if (
      experimentalOrbitEnabled &&
      sceneManager.getCameraMode() === 'orthographic'
    ) {
      azimuthSnapTargetDeg = null;
      pitchSnap = null;
      dragState = {
        kind: 'ortho-azimuth',
        startX: event.clientX,
        startY: event.clientY,
        lastX: event.clientX,
        lastY: event.clientY,
        rawAzimuthDeg: sceneManager.getOrthoAzimuthDeg(),
        rawElevationDeg: sceneManager.getElevationDeg(),
        isHandleHit: false,
        activatedRotation: false,
      };
      return;
    }

    plainPointerDownPos = { x: event.clientX, y: event.clientY };
  });

  /**
   * 指针移动：
   * - 拖拽状态：超过 6px 阈值后开始旋转，并实时应用磁吸/渲染；
   * - 非拖拽状态：根据悬停对象切换光标（把手 grab / 可行走 pointer / 实验模式 ew-resize）。
   */
  domElem.addEventListener('pointermove', (event: PointerEvent) => {
    if (dragState) {
      const totalDist = Math.hypot(
        event.clientX - dragState.startX,
        event.clientY - dragState.startY
      );

      // 正交视角拖拽：支持横向方位角与纵向俯仰角同步调节（可按轴锁过滤），并实时施加磁吸阻尼
      if (dragState.kind === 'ortho-azimuth') {
        if (!dragState.activatedRotation && totalDist >= CLICK_DRAG_THRESHOLD_PX) {
          dragState.activatedRotation = true;
        }
        if (dragState.activatedRotation) {
          // 水平向左拖增大方位角；纵向向下拖增大俯仰角（抬高视角），俯仰角限制在 10°~80°
          const allowAz = orbitAxis !== 'vertical';
          const allowEl = orbitAxis !== 'horizontal';
          const dx = dragState.lastX - event.clientX;
          const dy = event.clientY - (dragState.lastY ?? event.clientY);

          let nextAz: number | undefined;
          let nextEl: number | undefined;
          if (allowAz) {
            const rawAz =
              (dragState.rawAzimuthDeg ?? sceneManager.getOrthoAzimuthDeg()) +
              dx * ORBIT_DEG_PER_PIXEL;
            dragState.rawAzimuthDeg = rawAz;
            nextAz = applyAzimuthMagneticDetent(rawAz, targets(false));
          }
          if (allowEl) {
            const rawEl = Math.max(
              10,
              Math.min(
                80,
                (dragState.rawElevationDeg ?? sceneManager.getElevationDeg()) +
                  dy * ORBIT_DEG_PER_PIXEL
              )
            );
            dragState.rawElevationDeg = rawEl;
            nextEl = applyAzimuthMagneticDetent(rawEl, targets(true));
          }

          applyAngles(nextAz, nextEl);
          domElem.style.cursor = getOrbitCursor();
        }
        dragState.lastX = event.clientX;
        dragState.lastY = event.clientY;
        return;
      }

      // 机关拖拽：越过阈值时先检查阻塞，再标记未吸附并清除旧错位边
      const mechId = dragState.mechanismId!;
      const state = mechStates.get(mechId);
      if (!state) return;

      if (!dragState.activatedRotation && totalDist >= CLICK_DRAG_THRESHOLD_PX) {
        if (isMechanismBlocked(mechId)) {
          updateStatusBanner(
            '角色正在移动或位于该机关上，请先走回静态平台再旋转'
          );
          dragState = null;
          sceneManager.setOrbitTemporarilyPaused(false);
          return;
        }
        dragState.activatedRotation = true;
        state.snapTargetRad = null;
        targetRing.visible = false;
        graphManager.setMechanismState(mechId, 0, false);
        refreshGraphAndIllusions();
      }

      if (dragState.activatedRotation) {
        if (
          dragState.mechDragMode === 'plane' &&
          dragState.mechPlane &&
          dragState.mechPivot &&
          dragState.mechAxisVec &&
          dragState.lastPlaneVec
        ) {
          setRayFromClient(event.clientX, event.clientY);
          const intersected = raycaster.ray.intersectPlane(
            dragState.mechPlane,
            scratchHit
          );
          if (intersected) {
            projectPerpToAxis(
              scratchHit.sub(dragState.mechPivot),
              dragState.mechAxisVec,
              scratchRadial
            );
            if (scratchRadial.length() >= MIN_ACTIVE_PLANE_RADIUS) {
              const deltaRad = signedAngleAroundAxis(
                dragState.lastPlaneVec,
                scratchRadial,
                dragState.mechAxisVec,
                scratchCross
              );
              state.currentAngleRad += deltaRad;
              state.built.group.rotation[state.built.def.axis] =
                state.currentAngleRad;
              dragState.lastPlaneVec.copy(scratchRadial);
            }
          }
        } else {
          // 抓取轮轴把手或转轴附近时退回水平拖拽，并按相机上方向校正符号
          const dx = event.clientX - dragState.lastX;
          let sign = 1;
          if (dragState.mechAxisVec) {
            const cam = sceneManager.getActiveCamera();
            scratchCamUp.set(0, 1, 0).applyQuaternion(cam.quaternion);
            sign = scratchCamUp.dot(dragState.mechAxisVec) >= 0 ? 1 : -1;
          }
          state.currentAngleRad += dx * DRAG_RAD_PER_PIXEL * sign;
          state.built.group.rotation[state.built.def.axis] =
            state.currentAngleRad;
        }
        domElem.style.cursor = 'grabbing';
      }

      dragState.lastX = event.clientX;
      return;
    }

    const hoverMesh = pickMesh(event.clientX, event.clientY);
    if (hoverMesh?.userData.isHandle) {
      domElem.style.cursor = 'grab';
    } else if (hoverMesh?.userData.walkable) {
      domElem.style.cursor = 'pointer';
    } else if (
      experimentalOrbitEnabled &&
      sceneManager.getCameraMode() === 'orthographic'
    ) {
      domElem.style.cursor = getOrbitCursor();
    } else {
      domElem.style.cursor = 'default';
    }
  });

  /**
   * 指针抬起/取消，按拖拽类型收尾：
   * - 水平视角：若未拖动则视为点击行走；若拖动过则 5.5° 内安排松手吸附；
   * - 机关：拖动过 -> 吸附到最近 90° 倍数；未拖动且命中把手 -> +90°；否则视为点击行走；
   * - 普通点击：位移小于阈值才触发 tryWalkToMesh。
   */
  const finishPointerInteraction = (event: PointerEvent): void => {
    if (event.isPrimary === false) return;
    if (event.type === 'pointercancel' && !dragState?.activatedRotation) {
      dragState = null;
      plainPointerDownPos = null;
      sceneManager.setOrbitTemporarilyPaused(false);
      return;
    }
    if (dragState) {
      const currentDrag = dragState;
      dragState = null;
      sceneManager.setOrbitTemporarilyPaused(false);
      domElem.style.cursor = 'default';

      if (currentDrag.kind === 'ortho-azimuth') {
        if (!currentDrag.activatedRotation) {
          // 未超过拖拽阈值：按点击处理，尝试走向命中对象
          const hitMesh = pickMesh(event.clientX, event.clientY);
          if (hitMesh) tryWalkToMesh(hitMesh);
        } else {
          // 拖动松手：若接近某个磁吸目标则安排平滑吸附
          if (orbitAxis !== 'vertical') releaseAxis(false);
          if (orbitAxis !== 'horizontal') releaseAxis(true);
        }
        return;
      }

      const mechId = currentDrag.mechanismId!;
      const state = mechStates.get(mechId);
      if (!state) return;

      if (currentDrag.activatedRotation) {
        // 机关拖拽结束：目标角取最近 90° 倍数，主循环负责平滑吸附并在吸附后提交逻辑
        const snappedRad =
          Math.round(state.currentAngleRad / (Math.PI / 2)) * (Math.PI / 2);
        state.snapTargetRad = snappedRad;
        return;
      }

      if (currentDrag.isHandleHit) {
        // 点击轮轴把手但不拖动：等同于 +90° 按钮
        rotateMechanismByStep(mechId, 90);
      } else {
        // 点击机关方块本身但不拖动：当作普通行走点击
        const hitMesh = pickMesh(event.clientX, event.clientY);
        if (hitMesh) {
          tryWalkToMesh(hitMesh);
        }
      }
      return;
    }

    if (!plainPointerDownPos) return;
    const dx = event.clientX - plainPointerDownPos.x;
    const dy = event.clientY - plainPointerDownPos.y;
    plainPointerDownPos = null;

    // 位移超过阈值视为拖拽（取消点击行走）
    if (Math.hypot(dx, dy) > CLICK_DRAG_THRESHOLD_PX) {
      return;
    }

    const hitMesh = pickMesh(event.clientX, event.clientY);
    if (hitMesh) {
      tryWalkToMesh(hitMesh);
    }
  };

  domElem.addEventListener('pointerup', finishPointerInteraction);
  domElem.addEventListener('pointercancel', finishPointerInteraction);

  // ===== 初始化 HUD 并启动第 1 关 =====
  syncCameraHud(sceneManager.getCameraMode());
  syncDebugHud(debugVisualizer.isVisible());
  syncDetectorHud(illusionDetector.getMode());
  loadLevel(0);

  /**
   * 主循环回调（由 SceneManager 每帧在渲染前调用）：
   * 1. 机关吸附动画：以恒定角速度逼近目标，到达后提交逻辑状态并刷新图/错位边；
   * 2. 方位角/俯仰角松手吸附：沿最短角差方向恒定速度逼近，到达后刷新相机与判定；
   * 3. 第 3 关金灯晶石旋转/光环呼吸与蓝桥金桥过场动画；
   * 4. 接缝发光脉冲衰减；
   * 5. 角色路径推进，并把逻辑位置/朝向同步到 Three.js 角色模型。
   */
  sceneManager.start((deltaSec) => {
    // 1. 机关吸附动画
    for (const [mechId, state] of mechStates.entries()) {
      if (state.snapTargetRad === null) continue;

      const diff = state.snapTargetRad - state.currentAngleRad;
      const maxStep = SNAP_SPEED_RAD_PER_SEC * deltaSec;

      if (Math.abs(diff) <= maxStep || Math.abs(diff) < 1e-3) {
        // 到达目标角：吸附完成，提交 90° 倍数角度到逻辑层（settled=true）
        state.currentAngleRad = state.snapTargetRad;
        state.snapTargetRad = null;
        state.built.group.rotation[state.built.def.axis] = state.currentAngleRad;

        const snappedDeg = THREE.MathUtils.radToDeg(state.currentAngleRad);
        graphManager.setMechanismState(mechId, snappedDeg, true);
        refreshGraphAndIllusions();
      } else {
        // 未到达：按固定角速度向目标推进（仅更新渲染旋转，逻辑仍为未吸附）
        state.currentAngleRad += Math.sign(diff) * maxStep;
        state.built.group.rotation[state.built.def.axis] = state.currentAngleRad;
      }
    }

    // 2. 方位角松手吸附动画
    if (azimuthSnapTargetDeg !== null) {
      const currentAz = sceneManager.getOrthoAzimuthDeg();
      const deltaAz = shortestAngleDeltaDeg(currentAz, azimuthSnapTargetDeg);
      const maxStepAz = AZIMUTH_SNAP_SPEED_DEG_PER_SEC * deltaSec;
      if (Math.abs(deltaAz) <= maxStepAz || Math.abs(deltaAz) < 0.05) {
        const target = azimuthSnapTargetDeg;
        azimuthSnapTargetDeg = null;
        applyAngle(target);
      } else {
        applyAngle(currentAz + Math.sign(deltaAz) * maxStepAz);
      }
    }

    // 3. 俯仰角松手吸附动画（双轴关卡）
    if (pitchSnap !== null) {
      const current = sceneManager.getElevationDeg();
      const step = AZIMUTH_SNAP_SPEED_DEG_PER_SEC * deltaSec;
      const delta = pitchSnap - current;
      if (Math.abs(delta) <= step) {
        const target = pitchSnap;
        pitchSnap = null;
        applyAngle(target, true);
      } else {
        applyAngle(current + Math.sign(delta) * step, true);
      }
    }
    // 第 3 关金灯晶石缓慢自转、底座光环呼吸缩放
    if (builtLevel?.fixtures) {
      const { beacon, halo } = builtLevel.fixtures;
      beacon.rotation.y += deltaSec * 1.5;
      halo.scale.setScalar(1 + 0.1 * Math.sin(performance.now() * 0.004));
    }
    // 推进第 3 关蓝桥收起 / 金桥升起过场
    updateShift(deltaSec);
    // 4. 接缝发光：每帧推进时间与脉冲衰减
    seamGlowVisualizer.update(deltaSec);

    // 5. 角色：逻辑移动 -> 同步模型位置与朝向
    if (characterController && builtLevel) {
      characterController.update(deltaSec);
      const pos = characterController.getPosition();
      builtLevel.character.position.set(pos.x, pos.y, pos.z);
      builtLevel.character.rotation.y = characterController.getFacingYawRad();
    }
  });
}

bootstrap();
