import * as THREE from 'three';
import { OrbitControls } from 'three/examples/jsm/controls/OrbitControls.js';
import type { CameraMode, Vec3 } from '../types/level';

const ISO_DISTANCE = 35;
const DEFAULT_ISO_AZIMUTH_DEG = 45;
const ISO_ELEVATION_RAD = Math.atan(1 / Math.SQRT2); // 35.2643897°

export class SceneManager {
  public readonly scene: THREE.Scene;
  public readonly renderer: THREE.WebGLRenderer;
  public readonly orthoCamera: THREE.OrthographicCamera;
  public readonly perspCamera: THREE.PerspectiveCamera;
  public readonly controls: OrbitControls;
  public readonly viewportResolution = new THREE.Vector2(1, 1);

  private container: HTMLElement;
  private mode: CameraMode = 'orthographic';
  private elevation = ISO_ELEVATION_RAD;
  private orthoAzimuthDeg = DEFAULT_ISO_AZIMUTH_DEG;
  private orthoTarget = new THREE.Vector3(0, 0, 0);
  private orthoFrustumHeight = 11;

  private animationFrameId: number | null = null;
  private onBeforeRender?: (deltaSec: number) => void;
  private lastTimeMs = 0;

  constructor(container: HTMLElement) {
    this.container = container;
    const width = Math.max(container.clientWidth, 1);
    const height = Math.max(container.clientHeight, 1);
    const aspect = width / height;

    this.scene = new THREE.Scene();

    // 严禁开启实时阴影（ShadowMap），保持抗锯齿与 sRGB 色彩空间
    this.renderer = new THREE.WebGLRenderer({
      antialias: true,
      alpha: true,
      powerPreference: 'high-performance',
    });
    const dpr = Math.min(window.devicePixelRatio, 2);
    this.renderer.setPixelRatio(dpr);
    this.renderer.setSize(width, height);
    this.renderer.shadowMap.enabled = false;
    this.renderer.outputColorSpace = THREE.SRGBColorSpace;
    this.viewportResolution.set(width * dpr, height * dpr);
    container.appendChild(this.renderer.domElement);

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

    this.perspCamera = new THREE.PerspectiveCamera(45, aspect, 0.1, 200);
    this.perspCamera.position.set(11, 10, 12);
    this.perspCamera.lookAt(1.5, 1.0, 0.5);

    this.controls = new OrbitControls(this.perspCamera, this.renderer.domElement);
    this.controls.enableDamping = true;
    this.controls.dampingFactor = 0.08;
    this.controls.target.set(1.5, 1.0, 0.5);
    this.controls.minDistance = 4;
    this.controls.maxDistance = 45;
    this.controls.enabled = false;

    window.addEventListener('resize', this.handleResize);
  }

  public setLevelFraming(target: Vec3, frustumHeight: number): void {
    this.orthoTarget.set(target.x, target.y, target.z);
    this.orthoFrustumHeight = frustumHeight;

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
   * 水平单轴旋转正交相机（保持俯仰角 35.264° 不变）。
   */
  public setOrthoAzimuthDeg(azimuthDeg: number): void {
    const wrapped = ((azimuthDeg % 360) + 360) % 360;
    this.orthoAzimuthDeg = wrapped;
    this.updateOrthographicPose();
  }

  public getOrthoAzimuthDeg(): number {
    return this.orthoAzimuthDeg;
  }

  public getElevationDeg(): number {
    return THREE.MathUtils.radToDeg(this.elevation);
  }

  public setElevationDeg(deg: number): void {
    this.elevation = THREE.MathUtils.degToRad(THREE.MathUtils.clamp(deg, 10, 80));
    this.updateOrthographicPose();
  }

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

  public getCameraMode(): CameraMode {
    return this.mode;
  }

  public getActiveCamera(): THREE.Camera {
    return this.mode === 'orthographic' ? this.orthoCamera : this.perspCamera;
  }

  public getOrthographicViewDirection(): Vec3 {
    const dir = this.orthoCamera.position
      .clone()
      .sub(this.orthoTarget)
      .normalize();
    return { x: dir.x, y: dir.y, z: dir.z };
  }

  public setOrbitTemporarilyPaused(paused: boolean): void {
    if (this.mode === 'perspective') {
      this.controls.enabled = !paused;
    }
  }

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

    this.updateOrthoFrustum();

    this.perspCamera.aspect = aspect;
    this.perspCamera.updateProjectionMatrix();

    const dpr = Math.min(window.devicePixelRatio, 2);
    this.renderer.setPixelRatio(dpr);
    this.renderer.setSize(width, height);
    this.viewportResolution.set(width * dpr, height * dpr);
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
