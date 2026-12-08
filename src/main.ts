import './style.css';
import level1Json from './levels/level1.json';
import { LevelBuilder } from './render/LevelBuilder';
import { SceneManager } from './render/SceneManager';
import type { CameraMode, LevelData } from './types/level';

function bootstrap(): void {
  const container = document.getElementById('canvas-container');
  const toggleBtn = document.getElementById('btn-toggle-camera');
  const btnLabel = document.getElementById('camera-btn-label');
  const btnDot = document.getElementById('camera-dot');
  const cameraHint = document.getElementById('camera-hint');

  if (!container || !toggleBtn || !btnLabel || !btnDot || !cameraHint) {
    throw new Error('缺少必需的 DOM 容器或 HUD 控件');
  }

  const sceneManager = new SceneManager(container);
  const levelBuilder = new LevelBuilder();

  const levelData = level1Json as LevelData;
  const builtLevel = levelBuilder.build(levelData);
  sceneManager.scene.add(builtLevel.root);

  const syncCameraHud = (mode: CameraMode): void => {
    if (mode === 'orthographic') {
      btnLabel.textContent = '切换至：自由透视上帝视角';
      btnDot.classList.remove('is-perspective');
      cameraHint.textContent = '当前：正交等轴测视角（方位 45° / 俯仰 35.264°）';
    } else {
      btnLabel.textContent = '切换至：正交游玩视角';
      btnDot.classList.add('is-perspective');
      cameraHint.textContent = '当前：自由透视上帝视角（左键旋转 / 右键平移 / 滚轮缩放）';
    }
  };

  toggleBtn.addEventListener('click', () => {
    const nextMode = sceneManager.toggleCameraMode();
    syncCameraHud(nextMode);
  });

  syncCameraHud(sceneManager.getCameraMode());
  sceneManager.start();
}

bootstrap();
