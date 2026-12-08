import * as THREE from 'three';
import type { GraphManager } from '../core/GraphManager';
import type { WalkableNode } from '../types/level';

const NODE_Y_OFFSET = 0.16;
const ILLUSION_Y_OFFSET = 0.19;
const SPHERE_RADIUS = 0.1;

const NODE_COLORS = {
  normal: 0x38bdf8,
  start: 0x10b981,
  goal: 0xf59e0b,
  decorative: 0x94a3b8,
};

/**
 * 调试视图：在 3D 空间绘制所有可行走节点球及连线（绿 = 物理边，红 = 错位边）。
 * 默认隐藏，按 D 键或点击 HUD 开关切换显示。
 */
export class DebugVisualizer {
  public readonly root = new THREE.Group();

  private readonly sphereGeometry = new THREE.SphereGeometry(SPHERE_RADIUS, 12, 12);
  private readonly nodeMaterials = new Map<string, THREE.MeshBasicMaterial>();
  private readonly physicalLineMaterial = new THREE.LineBasicMaterial({
    color: 0x16a34a,
  });
  private readonly illusionLineMaterial = new THREE.LineBasicMaterial({
    color: 0xef4444,
  });

  private dynamicGeometries: THREE.BufferGeometry[] = [];

  constructor() {
    this.root.name = 'debug-graph-visualizer';
    this.root.visible = false;

    for (const [kind, hex] of Object.entries(NODE_COLORS)) {
      this.nodeMaterials.set(kind, new THREE.MeshBasicMaterial({ color: hex }));
    }
  }

  public isVisible(): boolean {
    return this.root.visible;
  }

  public setVisible(visible: boolean): void {
    this.root.visible = visible;
  }

  public toggle(): boolean {
    this.root.visible = !this.root.visible;
    return this.root.visible;
  }

  public rebuild(graph: GraphManager): void {
    this.clearChildren();

    const defaultMat = this.nodeMaterials.get('normal')!;
    for (const node of graph.getAllNodes()) {
      const mat = this.nodeMaterials.get(node.kind) ?? defaultMat;
      const sphere = new THREE.Mesh(this.sphereGeometry, mat);
      sphere.position.set(
        node.worldPos.x,
        node.worldPos.y + NODE_Y_OFFSET,
        node.worldPos.z
      );
      sphere.renderOrder = 10;
      this.root.add(sphere);
    }

    const physicalLines = this.buildEdgeSegments(
      graph.getPhysicalEdgePairs(),
      NODE_Y_OFFSET,
      this.physicalLineMaterial
    );
    if (physicalLines) {
      physicalLines.renderOrder = 9;
      this.root.add(physicalLines);
    }

    const illusionLines = this.buildEdgeSegments(
      graph.getIllusionEdgePairs(),
      ILLUSION_Y_OFFSET,
      this.illusionLineMaterial
    );
    if (illusionLines) {
      illusionLines.renderOrder = 11;
      this.root.add(illusionLines);
    }
  }

  private buildEdgeSegments(
    pairs: Array<[WalkableNode, WalkableNode]>,
    yOffset: number,
    material: THREE.LineBasicMaterial
  ): THREE.LineSegments | null {
    if (pairs.length === 0) return null;

    const positions = new Float32Array(pairs.length * 6);
    for (let i = 0; i < pairs.length; i++) {
      const [a, b] = pairs[i];
      const base = i * 6;
      positions[base] = a.worldPos.x;
      positions[base + 1] = a.worldPos.y + yOffset;
      positions[base + 2] = a.worldPos.z;
      positions[base + 3] = b.worldPos.x;
      positions[base + 4] = b.worldPos.y + yOffset;
      positions[base + 5] = b.worldPos.z;
    }

    const geometry = new THREE.BufferGeometry();
    geometry.setAttribute('position', new THREE.BufferAttribute(positions, 3));
    this.dynamicGeometries.push(geometry);

    return new THREE.LineSegments(geometry, material);
  }

  private clearChildren(): void {
    for (const geom of this.dynamicGeometries) {
      geom.dispose();
    }
    this.dynamicGeometries = [];
    this.root.clear();
  }

  public dispose(): void {
    this.clearChildren();
    this.sphereGeometry.dispose();
    for (const mat of this.nodeMaterials.values()) {
      mat.dispose();
    }
    this.physicalLineMaterial.dispose();
    this.illusionLineMaterial.dispose();
  }
}
