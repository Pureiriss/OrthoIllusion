/**
 * Three.js 场景与相机管理器。
 * 职责：
 * - 创建渲染器（MSAA、sRGB、禁用 ShadowMap）；
 * - 维护正交等轴测相机与自由透视相机，并支持一键切换；
 * - 支持正交相机水平/纵向双轴旋转（默认俯仰角 arctan(1/√2)）；
 * - 统一驱动 requestAnimationFrame 主循环与窗口缩放适配。
 */
import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import type { CameraMode, Vec3 } from '../types/level';

/** 等轴测相机到注视点的固定距离（仅影响正交相机位置，不影响缩放） */
const ISO_DISTANCE = 35;
/** 标准等轴测方位角（度） */
const DEFAULT_ISO_AZIMUTH_DEG = 45;
/** 等轴测俯仰角 = arctan(1/√2) ≈ 35.2643897° */
const ISO_ELEVATION_RAD = Math.atan(1 / Math.SQRT2);

export class SceneManager {
  public readonly scene: THREE.Scene;
  public readonly renderer: THREE.WebGLRenderer;
  /** 正交游玩相机：等轴测投影，避免透视变形破坏错觉 */
  public readonly orthoCamera: THREE.OrthographicCamera;
  /** 透视调试相机：自由旋转/平移/缩放，用于揭穿错位断层 */
  public readonly perspCamera: THREE.PerspectiveCamera;
  /** 仅绑定透视相机的 OrbitControls；正交模式下禁用 */
  public readonly controls: OrbitControls;
  /** 当前视口物理像素分辨率，供着色器屏幕渐变使用 */
  public readonly viewportResolution = new THREE.Vector2(1, 1);

  private container: HTMLElement;
  /** 当前活动相机模式，默认正交 */
  private mode: CameraMode = 'orthographic';
  /** 正交相机当前俯仰角（弧度），默认标准等轴测；第 3 关可动态调整 */
  private elevation = ISO_ELEVATION_RAD;
  /** 正交相机当前水平方位角（度，0~360） */
  private orthoAzimuthDeg = DEFAULT_ISO_AZIMUTH_DEG;
  /** 正交相机注视点（随关卡取景变化） */
  private orthoTarget = new THREE.Vector3(0, 0, 0);
  /** 正交视锥高度（世界单位），由关卡配置 */
  private orthoFrustumHeight = 11;

  private animationFrameId: number | null = null;
  /** 每帧渲染前的逻辑回调（机关吸附、角色更新、接缝脉冲） */
  private onBeforeRender?: (deltaSec: number) => void;
  private lastTimeMs = 0;

  /**
   * 初始化场景、渲染器、双相机与 OrbitControls。
   * 注意：始终不启用 ShadowMap，风格化明暗完全由自定义 GLSL 完成。
   */
  constructor(container: HTMLElement) {
    this.container = container;
    const width = Math.max(container.clientWidth, 1);
    const height = Math.max(container.clientHeight, 1);
    const aspect = width / height;

    this.scene = new THREE.Scene();

    // 严禁开启实时阴影（ShadowMap）；开启 MSAA，输出 sRGB
    this.renderer = new THREE.WebGLRenderer({
      antialias: true,
      alpha: true,
      powerPreference: 'high-performance',
    });
    // DPR 上限 2：兼顾高分屏清晰度与填充率
    const dpr = Math.min(window.devicePixelRatio, 2);
    this.renderer.setPixelRatio(dpr);
    this.renderer.setSize(width, height);
    this.renderer.shadowMap.enabled = false;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.viewportResolution.set(width * dpr, height * dpr);
    container.appendChild(this.renderer.domElement);

    // 正交相机：视锥高度由关卡配置，宽度按容器纵横比推导
    const halfH = this.orthoFrustumHeight / 2;
    const halfW = halfH * aspect;
    this.orthoCamera = new THREE.OrthographicCamera(
      -halfW,
      halfW,
      halfH,
      -halfH,
      0.1,
      200
    );
    this.updateOrthographicPose();

    // 透视相机：初始位置可由关卡取景重置，交由 OrbitControls 操控
    this.perspCamera = new THREE.PerspectiveCamera(45, aspect, 0.1, 200);
    this.perspCamera.position.set(11, 10, 12);
    this.perspCamera.lookAt(1.5, 1.0, 0.5);

    this.controls = new OrbitControls(this.perspCamera, this.renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.08;
    this.controls.target.set(1.5, 1.0, 0.5);
    this.controls.minDistance = 4;
    this.controls.maxDistance = 45;
    // 正交模式下禁用，防止误触旋转；切到透视模式时再启用
    this.controls.enabled = false;

    window.addEventListener('resize', this.handleResize);
  }

  /**
   * 按关卡配置设置正交取景目标/视锥高度，并同步透视相机的初始机位。
   */
  public setLevelFraming(target: Vec3, frustumHeight: number): void {
    this.orthoTarget.set(target.x, target.y, target.z);
    this.orthoFrustumHeight = frustumHeight;

    // 透视机位相对关卡中心偏置，保证俯瞰时整个关卡位于视野内
    const perspCenter = new THREE.Vector3(
      target.x + 1.5,
      target.y + 1.0,
      target.z + 0.5
    );
    this.controls.target.copy(perspCenter);
    this.perspCamera.position.set(
      perspCenter.x + frustumHeight * 0.9,
      perspCenter.y + frustumHeight * 0.78,
      perspCenter.z + frustumHeight * 1.05
    );
    this.controls.update();

    this.updateOrthoFrustum();
    this.updateOrthographicPose();
  }

  /**
   * 重置正交相机到标准等轴测角度（方位角 45°，俯仰角 35.264°）。
   */
  public resetIsometricCamera(): void {
    this.elevation = ISO_ELEVATION_RAD;
    this.orthoAzimuthDeg = DEFAULT_ISO_AZIMUTH_DEG;
    this.updateOrthographicPose();
  }

  /**
   * 水平单轴旋转正交相机（保持当前俯仰角不变，标准关卡为 35.264°）。
   * 传入角度会被环绕到 [0, 360)。
   */
  public setOrthoAzimuthDeg(azimuthDeg: number): void {
    const wrapped = ((azimuthDeg % 360) + 360) % 360;
    this.orthoAzimuthDeg = wrapped;
    this.updateOrthographicPose();
  }

  /** 获取正交相机当前方位角（度） */
  public getOrthoAzimuthDeg(): number {
    return this.orthoAzimuthDeg;
  }

  /**
   * 获取正交相机当前俯仰角（度），供双轴磁吸与 HUD 显示使用。
   */
  public getElevationDeg(): number {
    return THREE.MathUtils.radToDeg(this.elevation);
  }

  /**
   * 设置正交相机俯仰角（度），限制在 10°~80° 之间，避免俯视/仰视退化。
   */
  public setElevationDeg(deg: number): void {
    this.elevation = THREE.MathUtils.degToRad(THREE.MathUtils.clamp(deg, 10, 80));
    this.updateOrthographicPose();
  }

  /**
   * 由方位角与当前俯仰角计算正交相机球坐标位置并注视目标点。
   * 位置 = target + R * (cosEl*sinAz, sinEl, cosEl*cosAz)。
   * 只改位置不改视锥，因此旋转过程中投影尺度保持不变。
   */
  private updateOrthographicPose(): void {
    const azimuthRad = THREE.MathUtils.degToRad(this.orthoAzimuthDeg);
    const cosEl = Math.cos(this.elevation);

    const dx = ISO_DISTANCE * cosEl * Math.sin(azimuthRad);
    const dy = ISO_DISTANCE * Math.sin(this.elevation);
    const dz = ISO_DISTANCE * cosEl * Math.cos(azimuthRad);

    this.orthoCamera.position.set(
      this.orthoTarget.x + dx,
      this.orthoTarget.y + dy,
      this.orthoTarget.z + dz
    );
    this.orthoCamera.lookAt(this.orthoTarget);
    this.orthoCamera.updateMatrixWorld();
    this.orthoCamera.updateProjectionMatrix();
  }

  /** 依据容器纵横比与视锥高度重建正交投影矩阵 */
  private updateOrthoFrustum(): void {
    const width = Math.max(this.container.clientWidth, 1);
    const height = Math.max(this.container.clientHeight, 1);
    const aspect = width / height;
    const halfH = this.orthoFrustumHeight / 2;
    const halfW = halfH * aspect;

    this.orthoCamera.left = -halfW;
    this.orthoCamera.right = halfW;
    this.orthoCamera.top = halfH;
    this.orthoCamera.bottom = -halfH;
    this.orthoCamera.updateProjectionMatrix();
  }

  /** 当前相机模式 */
  public getCameraMode(): CameraMode {
    return this.mode;
  }

  /** 返回当前活动相机，供射线拾取与渲染使用 */
  public getActiveCamera(): THREE.Camera {
    return this.mode === 'orthographic' ? this.orthoCamera : this.perspCamera;
  }

  /**
   * 返回“目标指向相机”的正交视线单位向量。
   * 供 IllusionDetector 投影判定、CharacterController 接缝计算和接缝发光共用。
   */
  public getOrthographicViewDirection(): Vec3 {
    const dir = this.orthoCamera.position
      .clone()
      .sub(this.orthoTarget)
      .normalize();
    return { x: dir.x, y: dir.y, z: dir.z };
  }

  /** 交互期间临时暂停透视 OrbitControls（例如拖拽机关时避免相机同时转动） */
  public setOrbitTemporarilyPaused(paused: boolean): void {
    if (this.mode === 'perspective') {
      this.controls.enabled = !paused;
    }
  }

  /** 切换相机模式并同步 OrbitControls 启用状态；正交模式会刷新相机位姿 */
  public setCameraMode(nextMode: CameraMode): void {
    if (this.mode === nextMode) return;
    this.mode = nextMode;

    if (nextMode === 'perspective') {
      this.controls.enabled = true;
      this.controls.update();
    } else {
      this.controls.enabled = false;
      this.updateOrthographicPose();
    }
  }

  /** 在正交/透视之间切换并返回新模式 */
  public toggleCameraMode(): CameraMode {
    const next: CameraMode =
      this.mode === 'orthographic' ? 'perspective' : 'orthographic';
    this.setCameraMode(next);
    return next;
  }

  /** 启动主循环；每帧先执行逻辑回调，再渲染当前活动相机 */
  public start(onBeforeRender?: (deltaSec: number) => void): void {
    this.onBeforeRender = onBeforeRender;
    this.lastTimeMs = performance.now();
    this.loop(this.lastTimeMs);
  }

  private loop = (nowMs: number): void => {
    this.animationFrameId = requestAnimationFrame(this.loop);
    // 限制 delta 上限 0.1s：切后台恢复时避免角色/机关瞬移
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

  /** 窗口缩放：同步正交视锥、透视纵横比、DPR 与物理像素分辨率 */
  private handleResize = (): void => {
    const width = Math.max(this.container.clientWidth, 1);
    const height = Math.max(this.container.clientHeight, 1);
    const aspect = width / height;

    this.updateOrthoFrustum();

    this.perspCamera.aspect = aspect;
    this.perspCamera.updateProjectionMatrix();

    const dpr = Math.min(window.devicePixelRatio, 2);
    this.renderer.setPixelRatio(dpr);
    this.renderer.setSize(width, height);
    this.viewportResolution.set(width * dpr, height * dpr);
  };

  /** 停止渲染循环并释放控制器、渲染器与 DOM canvas */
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
