import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import type { CameraMode } from '../types/level';

/**
 * 标准等轴测角度：
 * - 方位角 (Azimuth): 45°
 * - 俯仰角 (Elevation): arctan(1 / sqrt(2)) ≈ 35.264°
 */
const ISO_DISTANCE = 35;
const ISO_FRUSTUM_HEIGHT = 11;

export class SceneManager {
  public readonly scene: THREE.Scene;
  public readonly renderer: THREE.WebGLRenderer;
  public readonly orthoCamera: THREE.OrthographicCamera;
  public readonly perspCamera: THREE.PerspectiveCamera;
  public readonly controls: OrbitControls;

  private container: HTMLElement;
  private mode: CameraMode = 'orthographic';
  private animationFrameId: number | null = null;
  private onBeforeRender?: (deltaSec: number) => void;
  private lastTimeMs = 0;

  constructor(container: HTMLElement) {
    this.container = container;
    const width = Math.max(container.clientWidth, 1);
    const height = Math.max(container.clientHeight, 1);
    const aspect = width / height;

    // 1. 初始化场景（无雾效干扰，背景透明以呈现 CSS 渐变天空）
    this.scene = new THREE.Scene();

    // 2. 初始化 WebGL 渲染器：开启抗锯齿，严禁开启实时阴影（ShadowMap）
    this.renderer = new THREE.WebGLRenderer({
      antialias: true,
      alpha: true,
      powerPreference: 'high-performance',
    });
    this.renderer.setPixelRatio(Math.min(window.devicePixelRatio, 2));
    this.renderer.setSize(width, height);
    this.renderer.shadowMap.enabled = false;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    container.appendChild(this.renderer.domElement);

    // 3. 配置标准等轴测正交相机（方位角 45°，俯仰角 35.264°）
    const halfH = ISO_FRUSTUM_HEIGHT / 2;
    const halfW = halfH * aspect;
    this.orthoCamera = new THREE.OrthographicCamera(
      -halfW,
      halfW,
      halfH,
      -halfH,
      0.1,
      200
    );
    this.resetIsometricCamera();

    // 4. 配置自由透视上帝视角相机与 OrbitControls
    this.perspCamera = new THREE.PerspectiveCamera(45, aspect, 0.1, 200);
    this.perspCamera.position.set(10, 9.5, 10);
    this.perspCamera.lookAt(0, 0, 0);

    this.controls = new OrbitControls(this.perspCamera, this.renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.08;
    this.controls.target.set(0, 0.3, 0);
    this.controls.minDistance = 4;
    this.controls.maxDistance = 45;
    this.controls.enabled = false;

    // 5. 添加无阴影风格化基础照明（Phase 4 将替换为自定义 GLSL Shader）
    this.setupMinimalLighting();

    window.addEventListener('resize', this.handleResize);
  }

  private setupMinimalLighting(): void {
    const ambient = new THREE.AmbientLight(0xfff6ef, 1.35);
    this.scene.add(ambient);

    const keyLight = new THREE.DirectionalLight(0xffffff, 1.45);
    keyLight.position.set(8, 16, 6);
    keyLight.castShadow = false;
    this.scene.add(keyLight);

    const fillLight = new THREE.DirectionalLight(0xc2dcf2, 0.65);
    fillLight.position.set(-10, 4, -8);
    fillLight.castShadow = false;
    this.scene.add(fillLight);
  }

  /**
   * 重置正交相机到严格数学等轴测视角：
   * 方向向量 (1, 1, 1) 在 XZ 平面的投影为 45° 方位角，
   * 仰角为 arctan(1 / sqrt(2)) ≈ 35.2643897°。
   */
  public resetIsometricCamera(): void {
    const azimuthRad = THREE.MathUtils.degToRad(45);
    const elevationRad = Math.atan(1 / Math.SQRT2); // 35.2643897°

    const cosEl = Math.cos(elevationRad);
    const x = ISO_DISTANCE * cosEl * Math.sin(azimuthRad);
    const y = ISO_DISTANCE * Math.sin(elevationRad);
    const z = ISO_DISTANCE * cosEl * Math.cos(azimuthRad);

    this.orthoCamera.position.set(x, y, z);
    this.orthoCamera.lookAt(0, 0, 0);
    this.orthoCamera.updateProjectionMatrix();
  }

  public getCameraMode(): CameraMode {
    return this.mode;
  }

  public getActiveCamera(): THREE.Camera {
    return this.mode === 'orthographic' ? this.orthoCamera : this.perspCamera;
  }

  public setCameraMode(nextMode: CameraMode): void {
    if (this.mode === nextMode) return;
    this.mode = nextMode;

    if (nextMode === 'perspective') {
      this.controls.enabled = true;
      this.controls.update();
    } else {
      this.controls.enabled = false;
      this.resetIsometricCamera();
    }
  }

  public toggleCameraMode(): CameraMode {
    const next: CameraMode =
      this.mode === 'orthographic' ? 'perspective' : 'orthographic';
    this.setCameraMode(next);
    return next;
  }

  public start(onBeforeRender?: (deltaSec: number) => void): void {
    this.onBeforeRender = onBeforeRender;
    this.lastTimeMs = performance.now();
    this.loop(this.lastTimeMs);
  }

  private loop = (nowMs: number): void => {
    this.animationFrameId = requestAnimationFrame(this.loop);
    const deltaSec = Math.min((nowMs - this.lastTimeMs) / 1000, 0.1);
    this.lastTimeMs = nowMs;

    if (this.mode === 'perspective') {
      this.controls.update();
    }

    if (this.onBeforeRender) {
      this.onBeforeRender(deltaSec);
    }

    this.renderer.render(this.scene, this.getActiveCamera());
  };

  private handleResize = (): void => {
    const width = Math.max(this.container.clientWidth, 1);
    const height = Math.max(this.container.clientHeight, 1);
    const aspect = width / height;

    const halfH = ISO_FRUSTUM_HEIGHT / 2;
    const halfW = halfH * aspect;
    this.orthoCamera.left = -halfW;
    this.orthoCamera.right = halfW;
    this.orthoCamera.top = halfH;
    this.orthoCamera.bottom = -halfH;
    this.orthoCamera.updateProjectionMatrix();

    this.perspCamera.aspect = aspect;
    this.perspCamera.updateProjectionMatrix();

    this.renderer.setSize(width, height);
  };

  public dispose(): void {
    if (this.animationFrameId !== null) {
      cancelAnimationFrame(this.animationFrameId);
      this.animationFrameId = null;
    }
    window.removeEventListener('resize', this.handleResize);
    this.controls.dispose();
    this.renderer.dispose();
    this.renderer.domElement.remove();
  }
}
