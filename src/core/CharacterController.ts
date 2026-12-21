/**
 * 角色移动控制器（纯逻辑，严禁依赖物理引擎）。
 * 移动完全由 BFS 路径驱动的分段线性插值实现：
 * - 物理边：节点中心 -> 目标节点中心；
 * - 错位边：当前节点中心 -> 当前方块接缝边缘 ->（中点瞬移）-> 目标方块接缝边缘 -> 目标节点中心。
 */
import type { PathStep, Vec3, WalkableNode } from '../types/level';
import { computeIllusionSeam } from './illusionMath';

/** 默认移动速度：网格单位 / 秒 */
const DEFAULT_MOVE_SPEED = 3.2;
/** 防止零长度分段导致除零 */
const MIN_SEGMENT_LEN = 1e-5;
/** 标准等轴测视线方向各分量（归一化的 (1,1,1)） */
const INV_SQRT3 = 1 / Math.sqrt(3);

function lerp(a: number, b: number, t: number): number {
  return a + (b - a) * t;
}

function lerpVec3(a: Vec3, b: Vec3, t: number): Vec3 {
  return {
    x: lerp(a.x, b.x, t),
    y: lerp(a.y, b.y, t),
    z: lerp(a.z, b.z, t),
  };
}

/**
 * 一次错位跨越的视觉转场数据。
 * 角色在前半段面向 entryEdge 行走，后半段从中点瞬移到 exitEdge 并面向目标中心。
 */
interface IllusionTransition {
  /** 当前（起点）方块的接缝边缘点（世界坐标） */
  entryEdge: Vec3;
  /** 目标方块的接缝边缘点（世界坐标，正交投影下与 entryEdge 视觉重合） */
  exitEdge: Vec3;
  /** 前半段面向 entryEdge 时的 yaw 角（弧度） */
  firstYawRad: number;
  /** 后半段从 exitEdge 走向目标中心时的 yaw 角（弧度） */
  secondYawRad: number;
}

/**
 * 基于图节点与线性插值的角色移动控制器（严禁使用物理引擎）。
 * 走过错位边时，先走到当前方块边缘，在视觉重合中点瞬移到目标方块边缘，再走向目标中心。
 */
export class CharacterController {
  /** 当前已到达（或出发点）的节点 id */
  private currentNodeId: string;
  /** 角色当前连续世界坐标（方块顶面高度） */
  private position: Vec3;
  /** 角色朝向（yaw，弧度），供渲染层旋转角色模型 */
  private facingYawRad = 0;
  /** 移动速度（网格单位/秒） */
  private readonly moveSpeed: number;

  // 正交相机视线方向（从场景目标指向相机），用于计算错位接缝边缘
  private viewDir: Vec3 = { x: INV_SQRT3, y: INV_SQRT3, z: INV_SQRT3 };

  /** 待走路径（不含当前 activeStep） */
  private pathQueue: PathStep[] = [];
  /** 当前正在执行的路径段；null 表示静止 */
  private activeStep: PathStep | null = null;
  /** 当前段为错位边时的转场数据；物理边时为 null */
  private activeIllusion: IllusionTransition | null = null;
  /** 当前段起点位置 */
  private segmentStartPos: Vec3;
  /** 当前段进度 0~1 */
  private segmentProgress = 0;
  /** 当前段长度（错位段固定为 1，用归一化进度控制中点瞬移） */
  private segmentLength = 1;

  /** 每完成一段路径到达节点时触发，用于第 3 关点灯/回程等节点事件 */
  public onStep?: (from: string, node: WalkableNode) => void;
  /** 整条路径走完且到达节点时触发，用于终点判定与 HUD 更新 */
  public onArrive?: (node: WalkableNode) => void;

  constructor(startNode: WalkableNode, moveSpeed = DEFAULT_MOVE_SPEED) {
    this.currentNodeId = startNode.id;
    this.position = { ...startNode.worldPos };
    this.segmentStartPos = { ...startNode.worldPos };
    this.moveSpeed = moveSpeed;
  }

  /** 注入“目标指向相机”的视线方向，内部会归一化；用于错位接缝计算 */
  public setViewDirection(dir: Vec3): void {
    const len = Math.hypot(dir.x, dir.y, dir.z);
    if (len > 1e-5) {
      this.viewDir = { x: dir.x / len, y: dir.y / len, z: dir.z / len };
    }
  }

  /** 将角色状态重置到指定起点节点，清空路径与当前段 */
  public reset(startNode: WalkableNode): void {
    this.currentNodeId = startNode.id;
    this.position = { ...startNode.worldPos };
    this.segmentStartPos = { ...startNode.worldPos };
    this.pathQueue = [];
    this.activeStep = null;
    this.activeIllusion = null;
    this.segmentProgress = 0;
    this.segmentLength = 1;
  }

  /** 返回当前位置引用（调用方只读，渲染层每帧拷贝到模型） */
  public getPosition(): Readonly<Vec3> {
    return this.position;
  }

  /** 返回当前朝向 yaw（弧度） */
  public getFacingYawRad(): number {
    return this.facingYawRad;
  }

  /** 返回最后一个已到达节点的 id */
  public getCurrentNodeId(): string {
    return this.currentNodeId;
  }

  /**
   * 寻路起点锚点：
   * 若正在向下一格移动，则以正在前往的节点作为新路径起点，避免中途斜穿网格。
   */
  public getNavigationOriginNodeId(): string {
    return this.activeStep ? this.activeStep.node.id : this.currentNodeId;
  }

  /** 是否正在移动（存在当前段或待走队列） */
  public isMoving(): boolean {
    return this.activeStep !== null || this.pathQueue.length > 0;
  }

  /**
   * 接受一条从当前节点出发的 BFS 路径。
   * steps[0] 是起点本身，因此排入队列的是 steps[1..]；
   * 若当前静止，立即启动第一段；若正在移动，则新路径在当前段结束后接管。
   */
  public setPath(steps: PathStep[]): void {
    if (steps.length <= 1) {
      if (!this.activeStep) {
        this.pathQueue = [];
      }
      return;
    }

    this.pathQueue = steps.slice(1);
    if (!this.activeStep) {
      this.beginNextSegment();
    }
  }

  /**
   * 按 delta 时间推进移动，允许一帧内跨越多个路径段。
   * 每段剩余距离 = (1 - progress) * segmentLength。
   */
  public update(deltaSec: number): void {
    if (!this.activeStep || deltaSec <= 0) {
      return;
    }

    let remainingDist = this.moveSpeed * deltaSec;

    while (this.activeStep && remainingDist > 0) {
      const distLeftInSeg = (1 - this.segmentProgress) * this.segmentLength;

      if (remainingDist >= distLeftInSeg) {
        // 本帧走完当前段：结算到达并开始下一段，余量继续消耗
        remainingDist -= distLeftInSeg;
        this.finishActiveSegment();
        this.beginNextSegment();
      } else {
        // 本帧未走完当前段：推进进度并求值位置
        this.segmentProgress += remainingDist / this.segmentLength;
        remainingDist = 0;
        this.position = this.evaluateActivePosition(this.segmentProgress);
      }
    }
  }

  /**
   * 取出队列下一段并初始化：
   * - 物理边：按实际欧氏长度计时，朝向指向目标节点；
   * - 错位边：构建边缘转场，长度固定为 1（视觉上两接缝边缘重合），
   *   朝向在 evaluateActivePosition 中随前后半段切换。
   */
  private beginNextSegment(): void {
    const next = this.pathQueue.shift() ?? null;
    if (!next) {
      this.activeStep = null;
      this.activeIllusion = null;
      return;
    }

    this.activeStep = next;
    this.segmentStartPos = { ...this.position };
    this.segmentProgress = 0;

    const endPos = next.node.worldPos;
    const dx = endPos.x - this.segmentStartPos.x;
    const dy = endPos.y - this.segmentStartPos.y;
    const dz = endPos.z - this.segmentStartPos.z;

    if (next.edgeType === 'illusion') {
      this.activeIllusion = this.buildIllusionTransition(
        this.segmentStartPos,
        endPos
      );
      this.segmentLength = 1;
      this.facingYawRad = this.activeIllusion.firstYawRad;
    } else {
      this.activeIllusion = null;
      this.segmentLength = Math.max(Math.hypot(dx, dy, dz), MIN_SEGMENT_LEN);
      if (Math.hypot(dx, dz) > MIN_SEGMENT_LEN) {
        this.facingYawRad = Math.atan2(dx, dz);
      }
    }
  }

  /**
   * 依据当前正交视线方向，计算错位跨越的入口/出口边缘点与两段朝向。
   * 若接缝方向退化，则保留当前朝向作为回退。
   */
  private buildIllusionTransition(
    startPos: Vec3,
    endPos: Vec3
  ): IllusionTransition {
    const seam = computeIllusionSeam(startPos, endPos, this.viewDir);
    if (!seam.startDir || !seam.endDir) {
      const fallbackYaw = this.facingYawRad;
      return {
        entryEdge: seam.entryEdge,
        exitEdge: seam.exitEdge,
        firstYawRad: fallbackYaw,
        secondYawRad: fallbackYaw,
      };
    }

    return {
      entryEdge: seam.entryEdge,
      exitEdge: seam.exitEdge,
      firstYawRad: Math.atan2(seam.startDir.x, seam.startDir.z),
      secondYawRad: Math.atan2(-seam.endDir.x, -seam.endDir.z),
    };
  }

  /**
   * 结算当前段到达：更新当前节点与位置，清空当前段。
   * 仅当整条路径队列清空时才触发 onArrive，避免中途点击时误判通关。
   */
  private finishActiveSegment(): void {
    if (!this.activeStep) return;
    const arrivedNode = this.activeStep.node;
    const previous = this.currentNodeId;
    this.currentNodeId = arrivedNode.id;
    this.onStep?.(previous, arrivedNode);
    this.position = { ...arrivedNode.worldPos };
    this.activeStep = null;
    this.activeIllusion = null;
    this.segmentProgress = 0;

    if (this.pathQueue.length === 0 && this.onArrive) {
      this.onArrive(arrivedNode);
    }
  }

  /**
   * 按进度 t∈[0,1] 求当前段位置。
   * - 物理边：起点到终点线性插值；
   * - 错位边：t<0.5 走向 entryEdge（t=0.5 恰好到达方块边缘）；
   *   t>=0.5 直接从 exitEdge 出发（即视觉重合中点处发生 3D 坐标瞬移），走向目标中心。
   */
  private evaluateActivePosition(t: number): Vec3 {
    if (!this.activeStep) {
      return this.position;
    }

    const endPos = this.activeStep.node.worldPos;
    if (this.activeStep.edgeType !== 'illusion' || !this.activeIllusion) {
      return lerpVec3(this.segmentStartPos, endPos, t);
    }

    if (t < 0.5) {
      this.facingYawRad = this.activeIllusion.firstYawRad;
      return lerpVec3(this.segmentStartPos, this.activeIllusion.entryEdge, t * 2);
    }

    this.facingYawRad = this.activeIllusion.secondYawRad;
    return lerpVec3(this.activeIllusion.exitEdge, endPos, (t - 0.5) * 2);
  }
}
