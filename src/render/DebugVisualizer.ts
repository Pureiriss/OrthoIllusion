/**
 * 调试视图：在 3D 空间绘制所有节点球及连线（绿 = 物理边，红 = 错位边）。
 * 节点球与线段均略微抬高到方块顶面之上，避免与方块表面发生深度冲突。
 * 默认隐藏，按 D 键或点击 HUD 开关切换显示。
 */
import * as THREE from 'three';
import type { GraphManager } from '../core/GraphManager';
import type { WalkableNode } from '../types/level';

/** 节点球与物理边相对顶面的抬高量 */
const NODE_Y_OFFSET = 0.16;
/** 错位边再抬高一点，与物理边分层显示 */
const ILLUSION_Y_OFFSET = 0.19;
const SPHERE_RADIUS = 0.1;

/** 不同语义节点的球体颜色 */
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
  /** 物理边材质：绿色 */
  private readonly physicalLineMaterial = new THREE.LineBasicMaterial({
    color: 0x16a34a,
  });
  /** 错位边材质：红色 */
  private readonly illusionLineMaterial = new THREE.LineBasicMaterial({
    color: 0xef4444,
  });

  /** 本帧/本次重建创建的 BufferGeometry，下次重建前统一释放 */
  private dynamicGeometries: THREE.BufferGeometry[] = [];

  constructor() {
    this.root.name = 'debug-graph-visualizer';
    this.root.visible = false;

    // 每种节点类型复用一份基础材质
    for (const [kind, hex] of Object.entries(NODE_COLORS)) {
      this.nodeMaterials.set(kind, new THREE.MeshBasicMaterial({ color: hex }));
    }
  }

  /** 调试视图当前是否可见 */
  public isVisible(): boolean {
    return this.root.visible;
  }

  /** 显式设置调试视图可见性 */
  public setVisible(visible: boolean): void {
    this.root.visible = visible;
  }

  /** 切换可见性并返回切换后的状态 */
  public toggle(): boolean {
    this.root.visible = !this.root.visible;
    return this.root.visible;
  }

  /**
   * 按当前图状态重建全部调试对象：
   * 先释放上次动态几何，再添加节点球、物理边、错位边。
   */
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

    // 物理边：绿色，renderOrder 9
    const physicalLines = this.buildEdgeSegments(
      graph.getPhysicalEdgePairs(),
      NODE_Y_OFFSET,
      this.physicalLineMaterial
    );
    if (physicalLines) {
      physicalLines.renderOrder = 9;
      this.root.add(physicalLines);
    }

    // 错位边：红色，renderOrder 11 置于最上层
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

  /**
   * 将边对列表打包为单个 LineSegments 的 position 属性。
   * 每条边占 6 个 float（两个端点 xyz），因此数组长度 = pairs * 6。
   */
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
    // 记录动态几何，下次清空时 dispose，防止 GPU 缓冲泄漏
    this.dynamicGeometries.push(geometry);

    return new THREE.LineSegments(geometry, material);
  }

  /** 释放动态几何并清空所有子对象；共享球体几何与材质保留 */
  private clearChildren(): void {
    for (const geom of this.dynamicGeometries) {
      geom.dispose();
    }
    this.dynamicGeometries = [];
    this.root.clear();
  }

  /** 释放全部资源（几何、节点材质、边材质） */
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
