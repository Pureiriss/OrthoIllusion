import * as THREE from 'three';
import { computeIllusionSeam } from '../core/illusionMath';
import type { Vec3, WalkableNode } from '../types/level';
import { createSeamGlowMaterial } from './Shaders';

/**
 * 错位边连通瞬间在视觉接缝处渲染微弱的发光高亮反馈。
 * 所有接缝面片共享同一平面几何与发光材质，仅随边集合变化重建 Mesh。
 * 平面初始位于 XZ 平面（rotateX(-90°)）；若接缝沿 Z 方向则再绕 Y 旋转 90°。
 */
export class SeamGlowVisualizer {
  public readonly root = new THREE.Group();

  /** 共享的接缝面片几何（宽 0.28、长 1.06，水平放置） */
  private readonly planeGeom = new THREE.PlaneGeometry(0.28, 1.06);
  /** 共享发光材质，uTime/uPulse/uOpacity 每帧更新 */
  private readonly material = createSeamGlowMaterial();
  private activeMeshes: THREE.Mesh[] = [];
  /** 上次边集合签名，用于避免每帧重建 */
  private lastSignature = '';
  /** 连通瞬间脉冲强度 0~1，指数衰减 */
  private pulse = 0;
  /** 整体透明度：有边为 1，无边为 0 */
  private opacity = 0;
  private elapsedSec = 0;

  constructor() {
    this.root.name = 'illusion-seam-glow';
    // 默认平面在 XY，旋转到 XZ 后作为顶面上的水平条带
    this.planeGeom.rotateX(-Math.PI / 2);
  }

  /**
   * 同步当前错位边集合并重建接缝面片。
   * 若边集合签名未变化则直接返回；集合从无到有或内容变化时触发脉冲。
   */
  public syncEdges(
    pairs: Array<[WalkableNode, WalkableNode]>,
    viewDir: Vec3
  ): void {
    // 无向边统一成 a~b 形式并排序，保证签名与顺序无关
    const signature = pairs
      .map(([a, b]) => (a.id < b.id ? `${a.id}~${b.id}` : `${b.id}~${a.id}`))
      .sort()
      .join('|');

    if (signature === this.lastSignature) {
      return;
    }

    const hadPairs = this.lastSignature.length > 0;
    this.lastSignature = signature;

    // 清除旧面片（几何与材质共享，无需 dispose）
    for (const mesh of this.activeMeshes) {
      this.root.remove(mesh);
    }
    this.activeMeshes = [];

    if (pairs.length === 0) {
      this.opacity = 0;
      this.pulse = 0;
      this.material.uniforms.uOpacity.value = 0;
      this.material.uniforms.uPulse.value = 0;
      return;
    }

    // 新错位边连通瞬间触发一次柔和脉冲高亮，随后由 update 指数衰减
    if (!hadPairs || signature.length > 0) {
      this.pulse = 1.0;
      this.opacity = 1.0;
    }

    for (const [nodeA, nodeB] of pairs) {
      // 用与角色相同的接缝数学，保证发光位置与实际跨越边缘一致
      const seam = computeIllusionSeam(nodeA.worldPos, nodeB.worldPos, viewDir);
      // 位置在视线方向的投影越大，表示离正交相机越近
      const depthA =
        nodeA.worldPos.x * viewDir.x +
        nodeA.worldPos.y * viewDir.y +
        nodeA.worldPos.z * viewDir.z;
      const depthB =
        nodeB.worldPos.x * viewDir.x +
        nodeB.worldPos.y * viewDir.y +
        nodeB.worldPos.z * viewDir.z;

      // 放置在距离正交相机更近的一侧边缘，避免被前景方块遮挡
      const seamCenter = depthA >= depthB ? seam.entryEdge : seam.exitEdge;

      const glowMesh = new THREE.Mesh(this.planeGeom, this.material);
      // 抬高 0.008 防止与方块顶面共面闪烁
      glowMesh.position.set(seamCenter.x, seamCenter.y + 0.008, seamCenter.z);
      // 接缝沿 Z 轴方向时旋转 90°，使条带与边缘平行
      if (seam.startDir && Math.abs(seam.startDir.z) > 0.5) {
        glowMesh.rotation.y = Math.PI / 2;
      }
      // 位于方块描边之上、调试线之下
      glowMesh.renderOrder = 4;

      this.root.add(glowMesh);
      this.activeMeshes.push(glowMesh);
    }
  }

  /** 每帧更新脉冲衰减与着色器 uniform；脉冲衰减速率 3.2/s */
  public update(deltaSec: number): void {
    this.elapsedSec += deltaSec;
    this.pulse *= Math.exp(-deltaSec * 3.2);
    if (this.pulse < 0.002) {
      this.pulse = 0;
    }

    this.material.uniforms.uTime.value = this.elapsedSec;
    this.material.uniforms.uPulse.value = this.pulse;
    this.material.uniforms.uOpacity.value = this.opacity;
  }

  /** 释放共享几何与材质 */
  public dispose(): void {
    this.planeGeom.dispose();
    this.material.dispose();
  }
}
