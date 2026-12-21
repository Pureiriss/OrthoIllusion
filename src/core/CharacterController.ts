import type { PathStep, Vec3, WalkableNode } from '../types/level';
import { computeIllusionSeam } from './illusionMath';

const DEFAULT_MOVE_SPEED = 3.2; // 网格单位 / 秒
const MIN_SEGMENT_LEN = 1e-5;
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

interface IllusionTransition {
  entryEdge: Vec3;
  exitEdge: Vec3;
  firstYawRad: number;
  secondYawRad: number;
}

/**
 * 基于图节点与线性插值的角色移动控制器（严禁使用物理引擎）。
 * 走过错位边时，先走到当前方块边缘，在视觉重合中点瞬移到目标方块边缘，再走向目标中心。
 */
export class CharacterController {
  private currentNodeId: string;
  private position: Vec3;
  private facingYawRad = 0;
  private readonly moveSpeed: number;

  // 正交相机朝向（从目标指向相机）
  private viewDir: Vec3 = { x: INV_SQRT3, y: INV_SQRT3, z: INV_SQRT3 };

  private pathQueue: PathStep[] = [];
  private activeStep: PathStep | null = null;
  private activeIllusion: IllusionTransition | null = null;
  private segmentStartPos: Vec3;
  private segmentProgress = 0;
  private segmentLength = 1;

  public onStep?: (from: string, node: WalkableNode) => void;
  public onArrive?: (node: WalkableNode) => void;

  constructor(startNode: WalkableNode, moveSpeed = DEFAULT_MOVE_SPEED) {
    this.currentNodeId = startNode.id;
    this.position = { ...startNode.worldPos };
    this.segmentStartPos = { ...startNode.worldPos };
    this.moveSpeed = moveSpeed;
  }

  public setViewDirection(dir: Vec3): void {
    const len = Math.hypot(dir.x, dir.y, dir.z);
    if (len > 1e-5) {
      this.viewDir = { x: dir.x / len, y: dir.y / len, z: dir.z / len };
    }
  }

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
