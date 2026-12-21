/**
 * 视觉错位边判定器（纯逻辑，不持有场景对象）。
 *
 * 支持两种模式：
 * - `rule`（模式 A）：机关旋转到规则指定角度，且相机方位角匹配时输出预设错位边；
 * - `projection`（模式 B）：把已吸附节点顶面的四条基本边投影到 NDC 屏幕空间，
 *   要求共线双端点重合、两方块位于接缝异侧、且无前景侧面遮挡，自动发现错位边。
 */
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
/** 标准等轴测方位角，规则未显式指定 cameraAzimuthDeg 时使用 */
const STANDARD_ISO_AZIMUTH_DEG = 45;
/** 模式 A 允许的相机方位角偏差（度） */
const RULE_AZIMUTH_TOLERANCE_DEG = 1.5;

/**
 * 方块顶面某条基本边的局部定义。
 * dir 为边从 c1 指向 c2 的方向（用于深度遮挡符号判断），c1/c2 为相对节点中心的端点偏移。
 */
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

/** 判定器初始化配置 */
export interface IllusionDetectorConfig {
  /** 初始判定模式 */
  mode: IllusionDetectionMode;
  /** 模式 A 使用的规则列表 */
  rules: IllusionRuleDef[];
  /** 正交相机；模式 B 投影与模式 A 方位判断都需要 */
  orthoCamera?: THREE.OrthographicCamera;
  /** 可覆盖默认 NDC 容差 */
  ndcEpsilon?: number;
}

/** NDC 屏幕平面上的二维点 */
interface ScreenPoint {
  x: number;
  y: number;
}

/** 一条基本边投影到屏幕后的信息（端点与中点） */
interface ProjectedEdge {
  /** 世界空间边方向，用于遮挡符号判断 */
  dir: Vec3;
  c1: ScreenPoint;
  c2: ScreenPoint;
  /** 接缝中点，用于异侧判断 */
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

  /** 切换判定模式（A 规则 / B 投影）；切换后需由调用方刷新图与可视化 */
  public setMode(mode: IllusionDetectionMode): void {
    this.mode = mode;
  }

  /** 获取当前判定模式 */
  public getMode(): IllusionDetectionMode {
    return this.mode;
  }

  /** 替换当前关卡的错位规则表 */
  public setRules(rules: IllusionRuleDef[]): void {
    this.rules = rules;
  }

  /** 注入/替换正交相机（用于方位角与 NDC 投影） */
  public setCamera(orthoCamera: THREE.OrthographicCamera): void {
    this.orthoCamera = orthoCamera;
  }

  /** 按当前模式检测全部错位边；返回空数组表示当前无连通 */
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
    // 俯仰角由相机世界朝向反算（视线向下时 y 分量为负）
    const pitch = this.orthoCamera
      ? THREE.MathUtils.radToDeg(Math.asin(-this.orthoCamera.getWorldDirection(this.scratchDir).y))
      : 35.264;

    const links: IllusionEdgeLink[] = [];

    for (const rule of this.rules) {
      const requiredAzimuth = rule.cameraAzimuthDeg ?? STANDARD_ISO_AZIMUTH_DEG;
      const azDiff = Math.abs(
        ((((currentAzimuth - requiredAzimuth) % 360) + 540) % 360) - 180
      );
      // 规则可额外指定 cameraElevationDeg；未指定时按标准 35.264° 校验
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

  /**
   * 由正交相机世界朝向反算水平方位角（度，范围 0~360）。
   * 相机朝向指向场景，取反得到“目标指向相机”的水平分量后使用 atan2(vx, vz)。
   */
  private getCameraAzimuthDeg(): number {
    if (!this.orthoCamera) return STANDARD_ISO_AZIMUTH_DEG;
    this.orthoCamera.getWorldDirection(this.scratchDir);
    const vx = -this.scratchDir.x;
    const vz = -this.scratchDir.z;
    return ((THREE.MathUtils.radToDeg(Math.atan2(vx, vz)) % 360) + 360) % 360;
  }

  /**
   * 模式 B：正交相机 NDC 2D 投影共线边缘判定。
   * 流程：
   * 1. 计算各向同性投影所需的视口纵横比；
   * 2. 将所有已吸附节点中心与四条基本边端点投影到 NDC；
   * 3. 两两测试（跳过物理相邻与距离过近者），执行共线、异侧、遮挡校验。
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

    // 未吸附的机关节点不参与投影，避免旋转过程中产生闪烁错位边
    const nodes = graph.getSettledNodes();
    const projectedCenters = new Map<string, ScreenPoint>();
    const projectedEdges = new Map<string, ProjectedEdge[]>();

    for (const node of nodes) {
      // 节点中心用于“异侧”判断
      projectedCenters.set(
        node.id,
        this.projectIsotropicPoint(node.worldPos, aspect)
      );
      // 顶面四条基本边的两端点投影，node.worldPos 已是方块顶面中心（gridY + 0.5）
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
        // 物理相邻的方块已有正常通路，无需重复建错位边
        if (graph.hasPhysicalEdge(a.id, b.id)) {
          continue;
        }

        // 距离过近（如机关旋转途中扫过的同层位置）不作为错位通道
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

  /**
   * 判断两节点是否存在一条“视觉上可跨越”的共享边。
   * 需同时满足三项约束，缺一不可：
   * - 深度遮挡：边方向的深度分量与两节点深度差同号，保证远景方块顶面朝向相机、
   *   不会被前景方块的侧壁挡住；
   * - 双端点重合：两条边的两个端点分别重合（允许端点顺序交换）；
   * - 异侧：两方块中心必须位于接缝中点的两侧。
   */
  private hasAlignedSharedEdge(
    a: WalkableNode,
    b: WalkableNode,
    centerA: ScreenPoint,
    centerB: ScreenPoint,
    edgesA: ProjectedEdge[],
    edgesB: ProjectedEdge[],
    viewDir: Vec3
  ): boolean {
    // 两节点的世界位移在视线（目标 -> 相机）上的投影，正值表示 b 比 a 更靠近相机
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
   * 非正方形视口下 NDC 的 x/y 单位长度不同，因此 x 乘以 aspect 统一为各向同性平面。
   */
  private projectIsotropicPoint(pos: Vec3, aspect: number): ScreenPoint {
    this.scratchVec.set(pos.x, pos.y, pos.z).project(this.orthoCamera!);
    return {
      x: this.scratchVec.x * aspect,
      y: this.scratchVec.y,
    };
  }

  /** 计算两个各向同性屏幕点之间的欧氏距离 */
  private screenDistance(a: ScreenPoint, b: ScreenPoint): number {
    return Math.hypot(a.x - b.x, a.y - b.y);
  }
}
