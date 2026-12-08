import * as THREE from 'three';
import './style.css';
import { CharacterController } from './core/CharacterController';
import { GraphManager } from './core/GraphManager';
import level1Json from './levels/level1.json';
import { DebugVisualizer } from './render/DebugVisualizer';
import { LevelBuilder } from './render/LevelBuilder';
import { SceneManager } from './render/SceneManager';
import type { CameraMode, GridCoord, LevelData } from './types/level';

const CLICK_DRAG_THRESHOLD_PX = 6;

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

function bootstrap(): void {
  const container = document.getElementById('canvas-container');
  const toggleCameraBtn = document.getElementById('btn-toggle-camera');
  const cameraLabel = document.getElementById('camera-btn-label');
  const cameraDot = document.getElementById('camera-dot');
  const cameraHint = document.getElementById('camera-hint');
  const toggleDebugBtn = document.getElementById('btn-toggle-debug');
  const debugLabel = document.getElementById('debug-btn-label');
  const debugDot = document.getElementById('debug-dot');

  if (
    !container ||
    !toggleCameraBtn ||
    !cameraLabel ||
    !cameraDot ||
    !cameraHint ||
    !toggleDebugBtn ||
    !debugLabel ||
    !debugDot
  ) {
    throw new Error('缺少必需的 DOM 容器或 HUD 控件');
  }

  // 1. 初始化渲染场景与关卡几何
  const sceneManager = new SceneManager(container);
  const levelBuilder = new LevelBuilder();
  const levelData = level1Json as LevelData;
  const builtLevel = levelBuilder.build(levelData);
  sceneManager.scene.add(builtLevel.root);

  const targetRing = createTargetRing();
  sceneManager.scene.add(targetRing);

  // 2. 初始化逻辑层：节点图与角色控制器
  const graphManager = new GraphManager();
  graphManager.buildFromLevel(levelData);

  const startNode = graphManager.getNodeAtCoord(levelData.start);
  if (!startNode) {
    throw new Error('关卡起点不在可行走节点图中');
  }

  const characterController = new CharacterController(startNode);
  characterController.onArrive = () => {
    targetRing.visible = false;
  };

  // 3. 初始化调试可视化（默认隐藏，按 D 键切换）
  const debugVisualizer = new DebugVisualizer();
  debugVisualizer.rebuild(graphManager);
  sceneManager.scene.add(debugVisualizer.root);

  // 4. HUD 状态同步
  const syncCameraHud = (mode: CameraMode): void => {
    if (mode === 'orthographic') {
      cameraLabel.textContent = '切换至：自由透视上帝视角';
      cameraDot.classList.remove('is-perspective');
      cameraHint.textContent = '当前：正交等轴测视角（方位 45° / 俯仰 35.264°）';
    } else {
      cameraLabel.textContent = '切换至：正交游玩视角';
      cameraDot.classList.add('is-perspective');
      cameraHint.textContent =
        '当前：自由透视上帝视角（左键旋转 / 右键平移 / 滚轮缩放）';
    }
  };

  const syncDebugHud = (visible: boolean): void => {
    debugLabel.textContent = visible ? '调试视图 (D)：开' : '调试视图 (D)：关';
    debugDot.classList.toggle('is-debug-on', visible);
    debugDot.classList.toggle('is-debug-off', !visible);
  };

  toggleCameraBtn.addEventListener('click', () => {
    syncCameraHud(sceneManager.toggleCameraMode());
  });

  toggleDebugBtn.addEventListener('click', () => {
    syncDebugHud(debugVisualizer.toggle());
  });

  window.addEventListener('keydown', (event: KeyboardEvent) => {
    if (event.ctrlKey || event.metaKey || event.altKey) return;
    if (event.key === 'd' || event.key === 'D') {
      syncDebugHud(debugVisualizer.toggle());
    }
  });

  // 5. 射线检测点击方块 -> BFS 寻路 -> 角色平滑移动
  const raycaster = new THREE.Raycaster();
  const ndcPointer = new THREE.Vector2();
  const blockMeshList = Array.from(builtLevel.blockMeshes.values());
  let pointerDownPos: { x: number; y: number } | null = null;

  const domElem = sceneManager.renderer.domElement;

  const updatePointerNdc = (clientX: number, clientY: number): void => {
    const rect = domElem.getBoundingClientRect();
    ndcPointer.x = ((clientX - rect.left) / rect.width) * 2 - 1;
    ndcPointer.y = -((clientY - rect.top) / rect.height) * 2 + 1;
  };

  const pickWalkableBlock = (
    clientX: number,
    clientY: number
  ): THREE.Mesh | null => {
    updatePointerNdc(clientX, clientY);
    raycaster.setFromCamera(ndcPointer, sceneManager.getActiveCamera());
    const hits = raycaster.intersectObjects(blockMeshList, false);
    if (hits.length === 0) return null;

    const hitMesh = hits[0].object as THREE.Mesh;
    return hitMesh.userData.walkable ? hitMesh : null;
  };

  domElem.addEventListener('pointerdown', (event: PointerEvent) => {
    if (event.button !== 0) return;
    pointerDownPos = { x: event.clientX, y: event.clientY };
  });

  domElem.addEventListener('pointermove', (event: PointerEvent) => {
    const hit = pickWalkableBlock(event.clientX, event.clientY);
    domElem.style.cursor = hit ? 'pointer' : 'default';
  });

  domElem.addEventListener('pointerup', (event: PointerEvent) => {
    if (event.button !== 0 || !pointerDownPos) return;
    const dx = event.clientX - pointerDownPos.x;
    const dy = event.clientY - pointerDownPos.y;
    pointerDownPos = null;

    // 过滤透视模式下 OrbitControls 的拖拽操作
    if (Math.hypot(dx, dy) > CLICK_DRAG_THRESHOLD_PX) {
      return;
    }

    const hitMesh = pickWalkableBlock(event.clientX, event.clientY);
    if (!hitMesh) return;

    const coord = hitMesh.userData.gridCoord as GridCoord | undefined;
    if (!coord) return;

    const targetNode = graphManager.getNodeAtCoord(coord);
    if (!targetNode) return;

    const originId = characterController.getNavigationOriginNodeId();
    const path = graphManager.findPath(originId, targetNode.id);
    if (!path || path.length === 0) return;

    if (path.length > 1) {
      targetRing.position.set(
        targetNode.worldPos.x,
        targetNode.worldPos.y + 0.015,
        targetNode.worldPos.z
      );
      targetRing.visible = true;
    }

    characterController.setPath(path);
  });

  syncCameraHud(sceneManager.getCameraMode());
  syncDebugHud(debugVisualizer.isVisible());

  // 6. 主渲染循环：同步角色逻辑坐标与朝向到 Three.js 网格
  sceneManager.start((deltaSec) => {
    characterController.update(deltaSec);
    const pos = characterController.getPosition();
    builtLevel.character.position.set(pos.x, pos.y, pos.z);
    builtLevel.character.rotation.y = characterController.getFacingYawRad();
  });
}

bootstrap();
