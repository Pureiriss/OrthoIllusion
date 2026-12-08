import * as THREE from 'three';
import { computeIllusionSeam } from '../core/illusionMath';
import type { Vec3, WalkableNode } from '../types/level';
import { createSeamGlowMaterial } from './Shaders';

/**
 * 错位边连通瞬间在视觉接缝处渲染微弱的发光高亮反馈。
 */
export class SeamGlowVisualizer {
  public readonly root = new THREE.Group();

  private readonly planeGeom = new THREE.PlaneGeometry(0.28, 1.06);
  private readonly material = createSeamGlowMaterial();
  private activeMeshes: THREE.Mesh[] = [];
  private lastSignature = '';
  private pulse = 0;
  private opacity = 0;
  private elapsedSec = 0;

  constructor() {
    this.root.name = 'illusion-seam-glow';
    this.planeGeom.rotateX(-Math.PI / 2);
  }

  public syncEdges(
    pairs: Array<[WalkableNode, WalkableNode]>,
    viewDir: Vec3
  ): void {
    const signature = pairs
      .map(([a, b]) => (a.id < b.id ? `${a.id}~${b.id}` : `${b.id}~${a.id}`))
      .sort()
      .join('|');

    if (signature === this.lastSignature) {
      return;
    }

    const hadPairs = this.lastSignature.length > 0;
    this.lastSignature = signature;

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

    // 新错位边连通瞬间触发一次柔和脉冲高亮
    if (!hadPairs || signature.length > 0) {
      this.pulse = 1.0;
      this.opacity = 1.0;
    }

    for (const [nodeA, nodeB] of pairs) {
      const seam = computeIllusionSeam(nodeA.worldPos, nodeB.worldPos, viewDir);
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
      glowMesh.position.set(seamCenter.x, seamCenter.y + 0.008, seamCenter.z);
      if (seam.startDir && Math.abs(seam.startDir.z) > 0.5) {
        glowMesh.rotation.y = Math.PI / 2;
      }
      glowMesh.renderOrder = 4;

      this.root.add(glowMesh);
      this.activeMeshes.push(glowMesh);
    }
  }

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

  public dispose(): void {
    this.planeGeom.dispose();
    this.material.dispose();
  }
}
