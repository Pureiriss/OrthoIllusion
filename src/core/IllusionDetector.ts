import * as THREE from 'three';
import type {
  IllusionDetectionMode,
  IllusionEdgeLink,
  IllusionRuleDef,
  Vec3,
  WalkableNode,
} from '../types/level';
import { type GraphManager, normalizeAngleDeg } from './GraphManager';

const DEFAULT_NDC_EPSILON = 0.012;

const EDGE_OFFSETS: ReadonlyArray<Vec3> = [
  { x: 0.5, y: 0, z: 0 },
  { x: -0.5, y: 0, z: 0 },
  { x: 0, y: 0, z: 0.5 },
  { x: 0, y: 0, z: -0.5 },
];

export interface IllusionDetectorConfig {
  mode: IllusionDetectionMode;
  rules: IllusionRuleDef[];
  orthoCamera?: THREE.OrthographicCamera;
  ndcEpsilon?: number;
}

interface NdcPoint {
  x: number;
  y: number;
}

/**
 * 视觉错位边判定器：
 * - 模式 A（rule）：机关旋转到指定角度时触发预设错位边。
 * - 模式 B（projection）：将节点世界坐标及边缘锚点通过正交相机投影至 NDC 2D 空间 [-1, 1]，
 *   当非物理相邻节点的 2D 距离小于 epsilon 时自动建立错位边。
 */
export class IllusionDetector {
  private mode: IllusionDetectionMode;
  private rules: IllusionRuleDef[];
  private orthoCamera?: THREE.OrthographicCamera;
  private ndcEpsilon: number;

  private readonly scratchVec = new THREE.Vector3();

  constructor(config: IllusionDetectorConfig) {
    this.mode = config.mode;
    this.rules = config.rules;
    this.orthoCamera = config.orthoCamera;
    this.ndcEpsilon = config.ndcEpsilon ?? DEFAULT_NDC_EPSILON;
  }

  public setMode(mode: IllusionDetectionMode): void {
    this.mode = mode;
  }

  public getMode(): IllusionDetectionMode {
    return this.mode;
  }

  public setRules(rules: IllusionRuleDef[]): void {
    this.rules = rules;
  }

  public setCamera(orthoCamera: THREE.OrthographicCamera): void {
    this.orthoCamera = orthoCamera;
  }

  public detect(graph: GraphManager): IllusionEdgeLink[] {
    if (this.mode === 'projection') {
      return this.detectByProjection(graph);
    }
    return this.detectByRules(graph);
  }

  /**
   * 模式 A：标准规则触发
   */
  public detectByRules(graph: GraphManager): IllusionEdgeLink[] {
    const links: IllusionEdgeLink[] = [];

    for (const rule of this.rules) {
      if (!graph.isMechanismSettled(rule.mechanismId)) {
        continue;
      }

      const currentAngle = normalizeAngleDeg(
        graph.getMechanismAngleDeg(rule.mechanismId)
      );
      const targetAngle = normalizeAngleDeg(rule.targetAngleDeg);
      if (currentAngle !== targetAngle) {
        continue;
      }

      const fromNode = graph.getNode(rule.fromNodeId);
      const toNode = graph.getNode(rule.toNodeId);
      if (
        fromNode &&
        toNode &&
        graph.isNodeSettled(fromNode) &&
        graph.isNodeSettled(toNode)
      ) {
        links.push({ fromId: fromNode.id, toId: toNode.id });
      }
    }

    return links;
  }

  /**
   * 模式 B：正交相机 NDC 2D 投影判定（[-1, 1] 空间）
   */
  public detectByProjection(graph: GraphManager): IllusionEdgeLink[] {
    if (!this.orthoCamera) {
      return [];
    }

    this.orthoCamera.updateMatrixWorld();
    const nodes = graph.getSettledNodes();
    const projectedCenters = new Map<string, NdcPoint>();
    const projectedEdges = new Map<string, NdcPoint[]>();

    for (const node of nodes) {
      projectedCenters.set(node.id, this.projectWorldPoint(node.worldPos));
      projectedEdges.set(
        node.id,
        EDGE_OFFSETS.map((offset) =>
          this.projectWorldPoint({
            x: node.worldPos.x + offset.x,
            y: node.worldPos.y + offset.y,
            z: node.worldPos.z + offset.z,
          })
        )
      );
    }

    const links: IllusionEdgeLink[] = [];
    for (let i = 0; i < nodes.length; i++) {
      const a = nodes[i];
      for (let j = i + 1; j < nodes.length; j++) {
        const b = nodes[j];
        if (graph.hasPhysicalEdge(a.id, b.id)) {
          continue;
        }
        const dist3D = Math.hypot(
          b.worldPos.x - a.worldPos.x,
          b.worldPos.y - a.worldPos.y,
          b.worldPos.z - a.worldPos.z
        );
        if (dist3D < 0.5) {
          continue;
        }

        if (this.areNodesVisuallyConnected(a, b, projectedCenters, projectedEdges)) {
          links.push({ fromId: a.id, toId: b.id });
        }
      }
    }

    return links;
  }

  private areNodesVisuallyConnected(
    a: WalkableNode,
    b: WalkableNode,
    centers: Map<string, NdcPoint>,
    edges: Map<string, NdcPoint[]>
  ): boolean {
    const centerA = centers.get(a.id)!;
    const centerB = centers.get(b.id)!;
    if (this.ndcDistance(centerA, centerB) < this.ndcEpsilon) {
      return true;
    }

    const edgesA = edges.get(a.id)!;
    const edgesB = edges.get(b.id)!;
    for (const pa of edgesA) {
      for (const pb of edgesB) {
        if (this.ndcDistance(pa, pb) < this.ndcEpsilon) {
          return true;
        }
      }
    }

    return false;
  }

  private projectWorldPoint(pos: Vec3): NdcPoint {
    this.scratchVec.set(pos.x, pos.y, pos.z).project(this.orthoCamera!);
    return { x: this.scratchVec.x, y: this.scratchVec.y };
  }

  private ndcDistance(a: NdcPoint, b: NdcPoint): number {
    return Math.hypot(a.x - b.x, a.y - b.y);
  }
}
