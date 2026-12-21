import * as THREE from 'three';
import type {
  IllusionDetectionMode,
  IllusionEdgeLink,
  IllusionRuleDef,
  Vec3,
  WalkableNode,
} from '../types/level';
import { type GraphManager, normalizeAngleDeg } from './GraphManager';

/**
 * 各向同性屏幕空间容差（以正交视口半高为基准 1.0）。
 * 约对应 0.065 网格单位（±1.2° 视角对齐容差），既顺滑可对准又杜绝明显错位误连。
 */
const DEFAULT_NDC_EPSILON = 0.011;
const STANDARD_ISO_AZIMUTH_DEG = 45;
const RULE_AZIMUTH_TOLERANCE_DEG = 1.5;

interface EdgeDefinition {
  dir: Vec3;
  c1: Vec3;
  c2: Vec3;
}

const CARDINAL_EDGES: ReadonlyArray<EdgeDefinition> = [
  {
    dir: { x: 1, y: 0, z: 0 },
    c1: { x: 0.5, y: 0, z: 0.5 },
    c2: { x: 0.5, y: 0, z: -0.5 },
  },
  {
    dir: { x: -1, y: 0, z: 0 },
    c1: { x: -0.5, y: 0, z: 0.5 },
    c2: { x: -0.5, y: 0, z: -0.5 },
  },
  {
    dir: { x: 0, y: 0, z: 1 },
    c1: { x: 0.5, y: 0, z: 0.5 },
    c2: { x: -0.5, y: 0, z: 0.5 },
  },
  {
    dir: { x: 0, y: 0, z: -1 },
    c1: { x: 0.5, y: 0, z: -0.5 },
    c2: { x: -0.5, y: 0, z: -0.5 },
  },
];

export interface IllusionDetectorConfig {
  mode: IllusionDetectionMode;
  rules: IllusionRuleDef[];
  orthoCamera?: THREE.OrthographicCamera;
  ndcEpsilon?: number;
}

interface ScreenPoint {
  x: number;
  y: number;
}

interface ProjectedEdge {
  dir: Vec3;
  c1: ScreenPoint;
  c2: ScreenPoint;
  mid: ScreenPoint;
}

/**
 * 视觉错位边判定器：
 * - 模式 A（rule）：机关旋转到指定角度且正交相机处于标准 45° 等轴测时触发预设错位边。
 * - 模式 B（projection）：将节点中心与顶面四条边端点通过正交相机矩阵投影至 NDC 2D 空间，
 *   严格校验：1) 边两端点同时重合 2) 两方块位于接缝异侧 3) 无前景侧面遮挡穿帮。
 */
export class IllusionDetector {
  private mode: IllusionDetectionMode;
  private rules: IllusionRuleDef[];
  private orthoCamera?: THREE.OrthographicCamera;
  private ndcEpsilon: number;

  private readonly scratchVec = new THREE.Vector3();
  private readonly scratchDir = new THREE.Vector3();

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
   * 模式 A：标准规则触发（校验机关角度与对应规则要求的相机方位角）
   */
  public detectByRules(graph: GraphManager): IllusionEdgeLink[] {
    const currentAzimuth = this.orthoCamera
      ? this.getCameraAzimuthDeg()
      : STANDARD_ISO_AZIMUTH_DEG;
    const pitch = this.orthoCamera
      ? THREE.MathUtils.radToDeg(Math.asin(-this.orthoCamera.getWorldDirection(this.scratchDir).y))
      : 35.264;

    const links: IllusionEdgeLink[] = [];

    for (const rule of this.rules) {
      const requiredAzimuth = rule.cameraAzimuthDeg ?? STANDARD_ISO_AZIMUTH_DEG;
      const azDiff = Math.abs(
        ((((currentAzimuth - requiredAzimuth) % 360) + 540) % 360) - 180
      );
      if (this.orthoCamera && Math.abs(pitch - (rule.cameraElevationDeg ?? 35.264)) > 1.5) continue;
      if (azDiff > RULE_AZIMUTH_TOLERANCE_DEG) {
        continue;
      }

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

  private getCameraAzimuthDeg(): number {
    if (!this.orthoCamera) return STANDARD_ISO_AZIMUTH_DEG;
    this.orthoCamera.getWorldDirection(this.scratchDir);
    const vx = -this.scratchDir.x;
    const vz = -this.scratchDir.z;
    return ((THREE.MathUtils.radToDeg(Math.atan2(vx, vz)) % 360) + 360) % 360;
  }

  /**
   * 模式 B：正交相机 NDC 2D 投影共线边缘判定
   */
  public detectByProjection(graph: GraphManager): IllusionEdgeLink[] {
    if (!this.orthoCamera) {
      return [];
    }

    this.orthoCamera.updateMatrixWorld();
    this.orthoCamera.getWorldDirection(this.scratchDir);
    // 从目标指向相机的单位视线方向
    const viewDir: Vec3 = {
      x: -this.scratchDir.x,
      y: -this.scratchDir.y,
      z: -this.scratchDir.z,
    };

    const frustumW = this.orthoCamera.right - this.orthoCamera.left;
    const frustumH = Math.max(this.orthoCamera.top - this.orthoCamera.bottom, 1e-5);
    const aspect = frustumW / frustumH;

    const nodes = graph.getSettledNodes();
    const projectedCenters = new Map<string, ScreenPoint>();
    const projectedEdges = new Map<string, ProjectedEdge[]>();

    for (const node of nodes) {
      projectedCenters.set(
        node.id,
        this.projectIsotropicPoint(node.worldPos, aspect)
      );
      projectedEdges.set(
        node.id,
        CARDINAL_EDGES.map((edgeDef) => {
          const c1 = this.projectIsotropicPoint(
            {
              x: node.worldPos.x + edgeDef.c1.x,
              y: node.worldPos.y,
              z: node.worldPos.z + edgeDef.c1.z,
            },
            aspect
          );
          const c2 = this.projectIsotropicPoint(
            {
              x: node.worldPos.x + edgeDef.c2.x,
              y: node.worldPos.y,
              z: node.worldPos.z + edgeDef.c2.z,
            },
            aspect
          );
          return {
            dir: edgeDef.dir,
            c1,
            c2,
            mid: { x: (c1.x + c2.x) * 0.5, y: (c1.y + c2.y) * 0.5 },
          };
        })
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

        if (
          this.hasAlignedSharedEdge(
            a,
            b,
            projectedCenters.get(a.id)!,
            projectedCenters.get(b.id)!,
            projectedEdges.get(a.id)!,
            projectedEdges.get(b.id)!,
            viewDir
          )
        ) {
          links.push({ fromId: a.id, toId: b.id });
        }
      }
    }

    return links;
  }

  private hasAlignedSharedEdge(
    a: WalkableNode,
    b: WalkableNode,
    centerA: ScreenPoint,
    centerB: ScreenPoint,
    edgesA: ProjectedEdge[],
    edgesB: ProjectedEdge[],
    viewDir: Vec3
  ): boolean {
    const diffWorld: Vec3 = {
      x: b.worldPos.x - a.worldPos.x,
      y: b.worldPos.y - a.worldPos.y,
      z: b.worldPos.z - a.worldPos.z,
    };
    const depthDelta =
      diffWorld.x * viewDir.x +
      diffWorld.y * viewDir.y +
      diffWorld.z * viewDir.z;

    for (const ea of edgesA) {
      // 1. 深度遮挡一致性校验：前景方块侧面不得遮挡远景方块顶面
      const dirDotView =
        ea.dir.x * viewDir.x + ea.dir.y * viewDir.y + ea.dir.z * viewDir.z;
      if (dirDotView * depthDelta <= 1e-4) {
        continue;
      }

      for (const eb of edgesB) {
        // 2. 共线边缘双端点同时重合校验（防止斜角单点相交误连）
        const directMatch =
          this.screenDistance(ea.c1, eb.c1) < this.ndcEpsilon &&
          this.screenDistance(ea.c2, eb.c2) < this.ndcEpsilon;
        const swappedMatch =
          this.screenDistance(ea.c1, eb.c2) < this.ndcEpsilon &&
          this.screenDistance(ea.c2, eb.c1) < this.ndcEpsilon;

        if (!directMatch && !swappedMatch) {
          continue;
        }

        // 3. 异侧校验：两方块顶面必须位于接缝两侧，禁止重叠方块互连
        const ax = centerA.x - ea.mid.x;
        const ay = centerA.y - ea.mid.y;
        const bx = centerB.x - ea.mid.x;
        const by = centerB.y - ea.mid.y;
        if (ax * bx + ay * by >= 0) {
          continue;
        }

        return true;
      }
    }

    return false;
  }

  /**
   * 通过正交相机投影至 NDC [-1, 1] 并按视口纵横比消除 X/Y 尺度畸变。
   */
  private projectIsotropicPoint(pos: Vec3, aspect: number): ScreenPoint {
    this.scratchVec.set(pos.x, pos.y, pos.z).project(this.orthoCamera!);
    return {
      x: this.scratchVec.x * aspect,
      y: this.scratchVec.y,
    };
  }

  private screenDistance(a: ScreenPoint, b: ScreenPoint): number {
    return Math.hypot(a.x - b.x, a.y - b.y);
  }
}
