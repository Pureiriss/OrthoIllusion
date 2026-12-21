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

const CLICK_DRAG_THRESHOLD_PX = 6;
const DRAG_RAD_PER_PIXEL = 0.011;
const ORBIT_DEG_PER_PIXEL = 0.28;
const SNAP_SPEED_RAD_PER_SEC = 10;
const ISO_AZIMUTH_TARGET_DEG = 45;
const AZIMUTH_DRAG_MAGNET_DEG = 2.2;
const AZIMUTH_SHOULDER_DEG = 4.0;
const AZIMUTH_RELEASE_SNAP_DEG = 5.5;
const AZIMUTH_SNAP_SPEED_DEG_PER_SEC = 28;

function shortestAngleDeltaDeg(fromDeg: number, toDeg: number): number {
  return ((((toDeg - fromDeg) % 360) + 540) % 360) - 180;
}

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

const LEVELS: LevelData[] = [level1Json as LevelData, level2Json as LevelData, level3Json as LevelData];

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

interface MechanismAnimState {
  built: BuiltMechanism;
  currentAngleRad: number;
  snapTargetRad: number | null;
}

interface DragState {
  kind: 'mechanism' | 'ortho-azimuth';
  mechanismId?: string;
  startX: number;
  startY: number;
  lastX: number;
  lastY?: number;
  rawAngle?: number;
  isHandleHit: boolean;
  activatedRotation: boolean;
}

function getEl<T extends HTMLElement>(id: string): T {
  const el = document.getElementById(id);
  if (!el) {
    throw new Error(`缺少必需的 DOM 元素: #${id}`);
  }
  return el as T;
}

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

  // 核心系统实例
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

  // 当前关卡运行时状态
  let currentLevelIndex = 0;
  let currentLevel: LevelData = LEVELS[0];
  let builtLevel: BuiltLevel | null = null;
  let characterController: CharacterController | null = null;
  let pickableMeshes: THREE.Mesh[] = [];
  const mechStates = new Map<string, MechanismAnimState>();

  let corridor: Corridor | null = null;
  let vertical = false;
  let pitchSnap: number | null = null;
  let hasReachedGoal = false;
  let experimentalOrbitEnabled = false;
  let azimuthSnapTargetDeg: number | null = null;
  let dragState: DragState | null = null;
  let plainPointerDownPos: { x: number; y: number } | null = null;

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
        Math.abs(pitch) > 0.05 ? (pitch > 0 ? '纵向向上拖，抬高视角' : '纵向向下拖，降低视角') :
        '检查桥头与平台是否对齐';
      return;
    }
    if (experimentalOrbitEnabled) {
      const az = sceneManager.getOrthoAzimuthDeg().toFixed(1);
      cameraHint.textContent = `当前：水平单轴正交实验（方位 ${az}° / 俯仰 35.264° · 拖动空白处或滑块旋转）`;
    } else {
      cameraHint.textContent = '当前：正交等轴测视角（方位 45° / 俯仰 35.264°）';
    }
  };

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

  const syncDebugHud = (visible: boolean): void => {
    debugLabel.textContent = visible ? '调试视图 (D)：开' : '调试视图 (D)：关';
    debugDot.classList.toggle('is-debug-on', visible);
    debugDot.classList.toggle('is-debug-off', !visible);
  };

  const syncDetectorHud = (mode: IllusionDetectionMode): void => {
    detectorLabel.textContent =
      mode === 'rule' ? '判定：模式A(规则)' : '判定：模式B(NDC投影)';
  };

  const getMagneticTargets = (): number[] =>
    corridor?.lit ? [corridor.returnAzimuth] :
    currentLevel.magneticAzimuths && currentLevel.magneticAzimuths.length > 0
      ? currentLevel.magneticAzimuths
      : [ISO_AZIMUTH_TARGET_DEG];

  const syncExpOrbitHud = (): void => {
    expOrbitLabel.textContent = experimentalOrbitEnabled
      ? '水平单轴旋转视角 (实验)：开'
      : '水平单轴旋转视角 (实验)：关';
    const perspective = sceneManager.getCameraMode() === 'perspective';
    toggleExpOrbitBtn.disabled = !!corridor && perspective;
    if (corridor) expOrbitLabel.textContent = (vertical ? '纵向 ↕' : '横向 ↔') + ' · 切换旋转轴 (Tab)';
    pitchPanel.classList.toggle('is-hidden', !corridor || perspective);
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

  const isMechanismBlocked = (mechanismId: string): boolean => {
    if (corridor && (corridor.shifting || corridor.activeBridge !== mechanismId)) return true;
    if (!characterController) return false;
    if (characterController.isMoving()) return true;
    const currentNode = graphManager.getNode(
      characterController.getCurrentNodeId()
    );
    return currentNode?.mechanismId === mechanismId;
  };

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
  let foldStart = 0;
  const startShift = () => {
    if (!corridor) return;
    foldStart = mechStates.get('bridge')!.currentAngleRad;
    graphManager.setMechanismState('bridge', 0, false);
    vertical = false;
    targetRing.visible = false;
    levelHint.textContent = '来路已断。金桥升起后，转动它接上高台，再从新的方向找回门后的路。';
    rebuildMechanismButtons();
    syncExpOrbitHud();
    refreshGraphAndIllusions();
  };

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

  const hideGoalBanner = (): void => {
    goalBanner.classList.add('is-hidden');
  };

  const showGoalBanner = (): void => {
    goalText.textContent =
      currentLevel.completionText ?? `恭喜完成 ${currentLevel.name}！`;
    const hasNext = currentLevelIndex < LEVELS.length - 1;
    goalNextBtn.classList.toggle('is-hidden', !hasNext);
    goalBanner.classList.remove('is-hidden');
  };

  const loadLevel = (index: number): void => {
    currentLevelIndex = index;
    currentLevel = LEVELS[index];
    corridor = currentLevel.corridor ? new Corridor(currentLevel.corridor) : null;
    vertical = false;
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

    if (builtLevel) {
      sceneManager.scene.remove(builtLevel.root);
      levelBuilder.disposeBuiltLevel(builtLevel);
      builtLevel = null;
    }

    sceneManager.setLevelFraming(
      currentLevel.cameraTarget ?? { x: 0, y: 0, z: 0 },
      currentLevel.orthoFrustumHeight ?? 11
    );
    sceneManager.resetIsometricCamera();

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

    builtLevel = levelBuilder.build(
      currentLevel,
      sceneManager.viewportResolution
    );
    sceneManager.scene.add(builtLevel.root);

    graphManager.buildFromLevel(currentLevel);
    illusionDetector.setRules(currentLevel.illusionRules ?? []);

    const startNode = graphManager.getNodeAtCoord(currentLevel.start);
    if (!startNode) {
      throw new Error(`关卡 ${currentLevel.id} 起点不在可行走节点图中`);
    }

    characterController = new CharacterController(startNode);
    characterController.setViewDirection(
      sceneManager.getOrthographicViewDirection()
    );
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
    characterController.onArrive = (node) => {
      targetRing.visible = false;
      if (node.kind === 'goal') {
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

    if (corridor) {
      const gold = mechStates.get('return')!;
      gold.built.group.position.y = gold.built.def.pivot.y - 3;
      graphManager.setMechanismState('return', 0, false);
    }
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

  const busy = () => !!corridor?.shifting || !!characterController?.isMoving() || !!dragState ||
    pitchSnap !== null || azimuthSnapTargetDeg !== null;

  const applyAngle = (deg: number, pitch = false): void => {
    if (pitch) sceneManager.setElevationDeg(deg);
    else sceneManager.setOrthoAzimuthDeg(deg);
    characterController?.setViewDirection(
      sceneManager.getOrthographicViewDirection()
    );
    syncExpOrbitHud();
    refreshGraphAndIllusions();
  };

  toggleExpOrbitBtn.addEventListener('click', () => {
    if (busy()) return;
    if (corridor) {
      if (sceneManager.getCameraMode() === 'orthographic') vertical = !vertical;
      syncExpOrbitHud();
      domElem.focus();
      return;
    }
    experimentalOrbitEnabled = !experimentalOrbitEnabled;
    if (experimentalOrbitEnabled) {
      sceneManager.setCameraMode('orthographic');
      syncCameraHud('orthographic');
      illusionDetector.setMode('projection');
      syncDetectorHud('projection');
    } else {
      sceneManager.resetIsometricCamera();
      characterController?.setViewDirection(
        sceneManager.getOrthographicViewDirection()
      );
    }
    syncExpOrbitHud();
    refreshGraphAndIllusions();
  });

  const targets = (pitch: boolean) => pitch
    ? (corridor?.lit ? [corridor.returnElevation] : currentLevel.magneticElevations ?? [])
    : getMagneticTargets();

  const releaseAxis = (pitch: boolean) => {
    const angle = pitch ? sceneManager.getElevationDeg() : sceneManager.getOrthoAzimuthDeg();
    const nearest = findNearestMagneticTarget(angle, targets(pitch));
    if (nearest.absDelta > AZIMUTH_RELEASE_SNAP_DEG || nearest.absDelta < 1e-6) return;
    if (pitch) pitchSnap = nearest.target;
    else azimuthSnapTargetDeg = nearest.target;
  };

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
    vertical = false;
    sceneManager.resetIsometricCamera();
    applyAngle(ISO_AZIMUTH_TARGET_DEG);
    domElem.focus();
  });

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

  // 射线检测与交互
  const raycaster = new THREE.Raycaster();
  const ndcPointer = new THREE.Vector2();
  const domElem = sceneManager.renderer.domElement;
  domElem.tabIndex = 0;
  domElem.setAttribute('aria-label', '关卡画布，Tab切轴，空格复位，Esc退出');

  const pickMesh = (clientX: number, clientY: number): THREE.Mesh | null => {
    const rect = domElem.getBoundingClientRect();
    ndcPointer.x = ((clientX - rect.left) / rect.width) * 2 - 1;
    ndcPointer.y = -((clientY - rect.top) / rect.height) * 2 + 1;
    raycaster.setFromCamera(ndcPointer, sceneManager.getActiveCamera());
    const hits = raycaster.intersectObjects(pickableMeshes, false);
    return hits.length > 0 ? (hits[0].object as THREE.Mesh) : null;
  };

  const tryWalkToMesh = (mesh: THREE.Mesh): void => {
    if (!characterController || !mesh.userData.walkable) return;
    const nodeId = mesh.userData.nodeId as string | undefined;
    if (!nodeId) return;

    const targetNode = graphManager.getNode(nodeId);
    if (!targetNode || !graphManager.isNodeSettled(targetNode)) return;

    if (busy() || (corridor && Array.from(mechStates.values()).some(m => m.snapTargetRad !== null))) return;
    if (corridor && !corridor.open && targetNode.kind === 'goal' && !corridor.lit) {
      updateStatusBanner('门已锁 · 请绕行至高台，先点亮金灯');
      return;
    }
    const originId = characterController.getNavigationOriginNodeId();
    const allowIllusion = sceneManager.getCameraMode() === 'orthographic';
    const path = graphManager.findPath(originId, targetNode.id, allowIllusion);
    if (!path || path.length === 0) {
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

  domElem.addEventListener('pointerdown', (event: PointerEvent) => {
    if (event.button !== 0 || event.isPrimary === false || busy()) return;
    if (corridor) domElem.focus();
    domElem.setPointerCapture(event.pointerId);

    const hitMesh = pickMesh(event.clientX, event.clientY);
    const mechanismId = hitMesh?.userData.mechanismId as string | undefined;

    if (corridor && mechanismId && mechanismId !== corridor.activeBridge) {
      updateStatusBanner(corridor.lit ? '蓝桥已收起，请操作金桥' : '先点亮高台上的金灯');
      return;
    }
    if (hitMesh && mechanismId) {
      dragState = {
        kind: 'mechanism',
        mechanismId,
        startX: event.clientX,
        startY: event.clientY,
        lastX: event.clientX,
        isHandleHit: Boolean(hitMesh.userData.isHandle),
        activatedRotation: false,
      };
      sceneManager.setOrbitTemporarilyPaused(true);
      return;
    }

    if (
      experimentalOrbitEnabled &&
      sceneManager.getCameraMode() === 'orthographic'
    ) {
      azimuthSnapTargetDeg = null;
      dragState = {
        kind: 'ortho-azimuth',
        startX: event.clientX,
        startY: event.clientY,
        lastX: event.clientX,
        lastY: event.clientY,
        rawAngle: vertical ? sceneManager.getElevationDeg() : sceneManager.getOrthoAzimuthDeg(),
        isHandleHit: false,
        activatedRotation: false,
      };
      return;
    }

    plainPointerDownPos = { x: event.clientX, y: event.clientY };
  });

  domElem.addEventListener('pointermove', (event: PointerEvent) => {
    if (dragState) {
      const totalDist = Math.hypot(
        event.clientX - dragState.startX,
        event.clientY - dragState.startY
      );

      if (dragState.kind === 'ortho-azimuth') {
        if (!dragState.activatedRotation && totalDist >= CLICK_DRAG_THRESHOLD_PX) {
          dragState.activatedRotation = true;
        }
        if (dragState.activatedRotation) {
          const delta = vertical ? dragState.lastY! - event.clientY : dragState.lastX - event.clientX;
          const previous = dragState.rawAngle ?? (vertical
            ? sceneManager.getElevationDeg() : sceneManager.getOrthoAzimuthDeg());
          const raw = previous + delta * ORBIT_DEG_PER_PIXEL;
          const angle = vertical ? Math.max(10, Math.min(80, raw)) : raw;
          dragState.rawAngle = angle;
          applyAngle(applyAzimuthMagneticDetent(angle, targets(vertical)), vertical);
          domElem.style.cursor = vertical ? 'ns-resize' : 'ew-resize';
        }
        dragState.lastX = event.clientX;
        dragState.lastY = event.clientY;
        return;
      }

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
        const dx = event.clientX - dragState.lastX;
        state.currentAngleRad += dx * DRAG_RAD_PER_PIXEL;
        state.built.group.rotation[state.built.def.axis] = state.currentAngleRad;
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
      domElem.style.cursor = vertical ? 'ns-resize' : 'ew-resize';
    } else {
      domElem.style.cursor = 'default';
    }
  });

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
          const hitMesh = pickMesh(event.clientX, event.clientY);
          if (hitMesh) tryWalkToMesh(hitMesh);
        } else {
          releaseAxis(vertical);
        }
        return;
      }

      const mechId = currentDrag.mechanismId!;
      const state = mechStates.get(mechId);
      if (!state) return;

      if (currentDrag.activatedRotation) {
        const snappedRad =
          Math.round(state.currentAngleRad / (Math.PI / 2)) * (Math.PI / 2);
        state.snapTargetRad = snappedRad;
        return;
      }

      if (currentDrag.isHandleHit) {
        rotateMechanismByStep(mechId, 90);
      } else {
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

  // 初始化并启动第 1 关
  syncCameraHud(sceneManager.getCameraMode());
  syncDebugHud(debugVisualizer.isVisible());
  syncDetectorHud(illusionDetector.getMode());
  loadLevel(0);

  sceneManager.start((deltaSec) => {
    for (const [mechId, state] of mechStates.entries()) {
      if (state.snapTargetRad === null) continue;

      const diff = state.snapTargetRad - state.currentAngleRad;
      const maxStep = SNAP_SPEED_RAD_PER_SEC * deltaSec;

      if (Math.abs(diff) <= maxStep || Math.abs(diff) < 1e-3) {
        state.currentAngleRad = state.snapTargetRad;
        state.snapTargetRad = null;
        state.built.group.rotation[state.built.def.axis] = state.currentAngleRad;

        const snappedDeg = THREE.MathUtils.radToDeg(state.currentAngleRad);
        graphManager.setMechanismState(mechId, snappedDeg, true);
        refreshGraphAndIllusions();
      } else {
        state.currentAngleRad += Math.sign(diff) * maxStep;
        state.built.group.rotation[state.built.def.axis] = state.currentAngleRad;
      }
    }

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
    if (builtLevel?.fixtures) {
      const { beacon, halo } = builtLevel.fixtures;
      beacon.rotation.y += deltaSec * 1.5;
      halo.scale.setScalar(1 + 0.1 * Math.sin(performance.now() * 0.004));
    }
    updateShift(deltaSec);
    seamGlowVisualizer.update(deltaSec);
    if (characterController && builtLevel) {
      characterController.update(deltaSec);
      const pos = characterController.getPosition();
      builtLevel.character.position.set(pos.x, pos.y, pos.z);
      builtLevel.character.rotation.y = characterController.getFacingYawRad();
    }
  });
}

bootstrap();
