import type { PathStep, Vec3, WalkableNode } from '../types/level';

const DEFAULT_MOVE_SPEED = 3.2; // 网格单位 / 秒
const MIN_SEGMENT_LEN = 1e-5;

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
 * 基于图节点与线性插值的角色移动控制器（严禁使用物理引擎）。
 * 预留跨错位边时的中点瞬移分段逻辑以支持 Phase 3。
 */
export class CharacterController {
  private currentNodeId: string;
  private position: Vec3;
  private facingYawRad = 0;
  private readonly moveSpeed: number;

  private pathQueue: PathStep[] = [];
  private activeStep: PathStep | null = null;
  private segmentStartPos: Vec3;
  private segmentProgress = 0; // [0, 1]
  private segmentLength = 1;

  public onArrive?: (node: WalkableNode) => void;

  constructor(startNode: WalkableNode, moveSpeed = DEFAULT_MOVE_SPEED) {
    this.currentNodeId = startNode.id;
    this.position = { ...startNode.worldPos };
    this.segmentStartPos = { ...startNode.worldPos };
    this.moveSpeed = moveSpeed;
  }

  public reset(startNode: WalkableNode): void {
    this.currentNodeId = startNode.id;
    this.position = { ...startNode.worldPos };
    this.segmentStartPos = { ...startNode.worldPos };
    this.pathQueue = [];
    this.activeStep = null;
    this.segmentProgress = 0;
    this.segmentLength = 1;
  }

  public getPosition(): Readonly<Vec3> {
    return this.position;
  }

  public getFacingYawRad(): number {
    return this.facingYawRad;
  }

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

  public isMoving(): boolean {
    return this.activeStep !== null || this.pathQueue.length > 0;
  }

  /**
   * 设置由 GraphManager.findPath 返回的路径。
   */
  public setPath(steps: PathStep[]): void {
    if (steps.length <= 1) {
      if (!this.activeStep) {
        this.pathQueue = [];
      }
      return;
    }

    // 跳过首元素（即当前锚点节点）
    this.pathQueue = steps.slice(1);
    if (!this.activeStep) {
      this.beginNextSegment();
    }
  }

  public update(deltaSec: number): void {
    if (!this.activeStep || deltaSec <= 0) {
      return;
    }

    let remainingDist = this.moveSpeed * deltaSec;

    while (this.activeStep && remainingDist > 0) {
      const distLeftInSeg = (1 - this.segmentProgress) * this.segmentLength;

      if (remainingDist >= distLeftInSeg) {
        remainingDist -= distLeftInSeg;
        this.finishActiveSegment();
        this.beginNextSegment();
      } else {
        this.segmentProgress += remainingDist / this.segmentLength;
        remainingDist = 0;
        this.position = this.evaluateActivePosition(this.segmentProgress);
      }
    }
  }

  private beginNextSegment(): void {
    const next = this.pathQueue.shift() ?? null;
    if (!next) {
      this.activeStep = null;
      return;
    }

    this.activeStep = next;
    this.segmentStartPos = { ...this.position };
    this.segmentProgress = 0;

    const targetPos = next.node.worldPos;
    const dx = targetPos.x - this.segmentStartPos.x;
    const dy = targetPos.y - this.segmentStartPos.y;
    const dz = targetPos.z - this.segmentStartPos.z;

    // 错位边按单位步长估算耗时，物理边按实际欧氏距离
    this.segmentLength =
      next.edgeType === 'illusion'
        ? 1
        : Math.max(Math.hypot(dx, dy, dz), MIN_SEGMENT_LEN);

    if (Math.hypot(dx, dz) > MIN_SEGMENT_LEN) {
      this.facingYawRad = Math.atan2(dx, dz);
    }
  }

  private finishActiveSegment(): void {
    if (!this.activeStep) return;
    const arrivedNode = this.activeStep.node;
    this.currentNodeId = arrivedNode.id;
    this.position = { ...arrivedNode.worldPos };
    this.activeStep = null;
    this.segmentProgress = 0;

    if (this.pathQueue.length === 0 && this.onArrive) {
      this.onArrive(arrivedNode);
    }
  }

  private evaluateActivePosition(t: number): Vec3 {
    if (!this.activeStep) {
      return this.position;
    }

    const endPos = this.activeStep.node.worldPos;

    // 物理边：标准线性插值
    if (this.activeStep.edgeType !== 'illusion') {
      return lerpVec3(this.segmentStartPos, endPos, t);
    }

    // 预留错位边（Phase 3）：前半段走向当前边缘，中点 t >= 0.5 瞬移到目标边缘再走向中心
    const halfOffsetStart = {
      x: (this.segmentStartPos.x + endPos.x) * 0.5,
      y: this.segmentStartPos.y,
      z: (this.segmentStartPos.z + endPos.z) * 0.5,
    };
    if (t < 0.5) {
      return lerpVec3(this.segmentStartPos, halfOffsetStart, t * 2);
    }
    const halfOffsetEnd = {
      x: halfOffsetStart.x,
      y: endPos.y,
      z: halfOffsetStart.z,
    };
    return lerpVec3(halfOffsetEnd, endPos, (t - 0.5) * 2);
  }
}
