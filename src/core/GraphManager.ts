import type {
  BlockDef,
  EdgeType,
  GridCoord,
  IllusionEdgeLink,
  LevelData,
  MechanismDef,
  PathStep,
  RotationAxis,
  WalkableNode,
} from '../types/level';

const DIST_EPSILON = 1e-4;

export function makeCoordKey(coord: GridCoord): string {
  return `${coord.x},${coord.y},${coord.z}`;
}

export function normalizeQuarterTurns(angleDeg: number): number {
  const turns = Math.round(angleDeg / 90);
  return ((turns % 4) + 4) % 4;
}

export function normalizeAngleDeg(angleDeg: number): number {
  return normalizeQuarterTurns(angleDeg) * 90;
}

/**
 * 对局部整数网格坐标执行严格 90° 倍数的右手定则旋转，避免浮点误差漂移。
 */
export function rotateLocalGridCoord(
  local: GridCoord,
  axis: RotationAxis,
  angleDeg: number
): GridCoord {
  const turns = normalizeQuarterTurns(angleDeg);
  let { x, y, z } = local;

  for (let i = 0; i < turns; i++) {
    if (axis === 'y') {
      const nextX = z;
      const nextZ = -x;
      x = nextX;
      z = nextZ;
    } else if (axis === 'x') {
      const nextY = -z;
      const nextZ = y;
      y = nextY;
      z = nextZ;
    } else {
      const nextX = -y;
      const nextY = x;
      x = nextX;
      y = nextY;
    }
  }

  return { x, y, z };
}

interface MechanismState {
  def: MechanismDef;
  angleDeg: number;
  settled: boolean;
}

/**
 * 维护可行走节点图、物理邻接边、视觉错位边以及标准 BFS 寻路。
 * 严格保持纯逻辑层，不依赖 Three.js 渲染对象。
 */
export class GraphManager {
  private gate: [string, string] | null = null;

  public openGate(): void {
    this.gate = null;
    this.rebuildCoordLookupAndPhysicalEdges();
  }

  private readonly nodes = new Map<string, WalkableNode>();
  private readonly coordToNodeId = new Map<string, string>();
  private readonly physicalEdges = new Map<string, Set<string>>();
  private readonly illusionEdges = new Map<string, Set<string>>();
  private readonly mechanisms = new Map<string, MechanismState>();

  /**
   * 根据关卡 JSON 重建静态与机关节点图，并自动计算物理相邻边。
   */
  public buildFromLevel(level: LevelData): void {
    this.gate = level.corridor && level.goal
      ? [makeCoordKey(level.start), makeCoordKey(level.goal)] : null;
    this.nodes.clear();
    this.coordToNodeId.clear();
    this.physicalEdges.clear();
    this.illusionEdges.clear();
    this.mechanisms.clear();

    for (const block of level.blocks) {
      this.registerStaticBlockNode(block);
    }

    for (const mech of level.mechanisms ?? []) {
      const initialAngleDeg = normalizeAngleDeg(mech.initialAngleDeg ?? 0);
      this.mechanisms.set(mech.id, {
        def: mech,
        angleDeg: initialAngleDeg,
        settled: true,
      });

      for (const localBlock of mech.blocks) {
        this.registerMechanismBlockNode(mech, localBlock, initialAngleDeg);
      }
    }

    this.rebuildCoordLookupAndPhysicalEdges();
  }

  private registerStaticBlockNode(block: BlockDef): void {
    const kind = block.kind ?? 'normal';
    if (block.walkable === false || kind === 'decorative') {
      return;
    }

    const key = makeCoordKey(block);
    const id = block.id ?? key;

    const node: WalkableNode = {
      id,
      gridCoord: { x: block.x, y: block.y, z: block.z },
      worldPos: { x: block.x, y: block.y + 0.5, z: block.z },
      kind,
    };

    this.nodes.set(id, node);
    this.physicalEdges.set(id, new Set());
    this.illusionEdges.set(id, new Set());
  }

  private registerMechanismBlockNode(
    mech: MechanismDef,
    localBlock: BlockDef,
    angleDeg: number
  ): void {
    const kind = localBlock.kind ?? 'normal';
    if (localBlock.walkable === false || kind === 'decorative') {
      return;
    }

    const localCoord: GridCoord = {
      x: localBlock.x,
      y: localBlock.y,
      z: localBlock.z,
    };
    const id = localBlock.id ?? `${mech.id}:${makeCoordKey(localCoord)}`;
    const worldCoord = this.computeMechanismWorldCoord(mech, localCoord, angleDeg);

    const node: WalkableNode = {
      id,
      gridCoord: worldCoord,
      worldPos: { x: worldCoord.x, y: worldCoord.y + 0.5, z: worldCoord.z },
      kind,
      mechanismId: mech.id,
      localCoord,
    };

    this.nodes.set(id, node);
    this.physicalEdges.set(id, new Set());
    this.illusionEdges.set(id, new Set());
  }

  private computeMechanismWorldCoord(
    mech: MechanismDef,
    localCoord: GridCoord,
    angleDeg: number
  ): GridCoord {
    const rotated = rotateLocalGridCoord(localCoord, mech.axis, angleDeg);
    return {
      x: mech.pivot.x + rotated.x,
      y: mech.pivot.y + rotated.y,
      z: mech.pivot.z + rotated.z,
    };
  }

  /**
   * 更新机关的逻辑状态。
   * 当机关旋转吸附到 90° 倍数（settled = true）时，同步节点坐标并重算物理邻接边。
   */
  public setMechanismState(
    mechanismId: string,
    angleDeg: number,
    settled: boolean
  ): void {
    const state = this.mechanisms.get(mechanismId);
    if (!state) return;

    state.settled = settled;
    if (settled) {
      state.angleDeg = normalizeAngleDeg(angleDeg);
      for (const node of this.nodes.values()) {
        if (node.mechanismId === mechanismId && node.localCoord) {
          const worldCoord = this.computeMechanismWorldCoord(
            state.def,
            node.localCoord,
            state.angleDeg
          );
          node.gridCoord = worldCoord;
          node.worldPos = {
            x: worldCoord.x,
            y: worldCoord.y + 0.5,
            z: worldCoord.z,
          };
        }
      }
    }

    this.rebuildCoordLookupAndPhysicalEdges();
  }

  public getMechanismAngleDeg(mechanismId: string): number {
    return this.mechanisms.get(mechanismId)?.angleDeg ?? 0;
  }

  public isMechanismSettled(mechanismId: string): boolean {
    return this.mechanisms.get(mechanismId)?.settled ?? true;
  }

  public isNodeSettled(node: WalkableNode): boolean {
    return !node.mechanismId || this.isMechanismSettled(node.mechanismId);
  }

  public rebuildCoordLookupAndPhysicalEdges(): void {
    this.coordToNodeId.clear();
    for (const neighbors of this.physicalEdges.values()) {
      neighbors.clear();
    }

    const activeNodes: WalkableNode[] = [];
    for (const node of this.nodes.values()) {
      if (!this.isNodeSettled(node)) continue;
      this.coordToNodeId.set(makeCoordKey(node.gridCoord), node.id);
      activeNodes.push(node);
    }

    for (let i = 0; i < activeNodes.length; i++) {
      const a = activeNodes[i];
      for (let j = i + 1; j < activeNodes.length; j++) {
        const b = activeNodes[j];
        // 每次机关落位都会重建物理边，不能只在初次加载时删边。
        if (this.gate?.includes(a.id) && this.gate.includes(b.id)) continue;
        if (this.isPhysicallyAdjacent(a, b)) {
          this.addUndirectedEdge(this.physicalEdges, a.id, b.id);
        }
      }
    }
  }

  private isPhysicallyAdjacent(a: WalkableNode, b: WalkableNode): boolean {
    const dx = b.worldPos.x - a.worldPos.x;
    const dy = b.worldPos.y - a.worldPos.y;
    const dz = b.worldPos.z - a.worldPos.z;

    const euclideanDist = Math.hypot(dx, dy, dz);
    const isUnitDistance = Math.abs(euclideanDist - 1) < DIST_EPSILON;
    const isValidHeightDiff = Math.abs(dy) < DIST_EPSILON;

    return isUnitDistance && isValidHeightDiff;
  }

  public hasPhysicalEdge(aId: string, bId: string): boolean {
    return this.physicalEdges.get(aId)?.has(bId) ?? false;
  }

  /**
   * 替换当前所有视觉错位边（由 IllusionDetector 调用）。
   */
  public setIllusionEdges(links: ReadonlyArray<IllusionEdgeLink>): void {
    for (const neighbors of this.illusionEdges.values()) {
      neighbors.clear();
    }
    for (const link of links) {
      const a = this.nodes.get(link.fromId);
      const b = this.nodes.get(link.toId);
      if (
        a &&
        b &&
        a.id !== b.id &&
        this.isNodeSettled(a) &&
        this.isNodeSettled(b) &&
        !this.hasPhysicalEdge(a.id, b.id)
      ) {
        this.addUndirectedEdge(this.illusionEdges, a.id, b.id);
      }
    }
  }

  private addUndirectedEdge(
    adj: Map<string, Set<string>>,
    aId: string,
    bId: string
  ): void {
    adj.get(aId)?.add(bId);
    adj.get(bId)?.add(aId);
  }

  public getNode(id: string): WalkableNode | undefined {
    return this.nodes.get(id);
  }

  public getNodeAtCoord(coord: GridCoord): WalkableNode | undefined {
    const id = this.coordToNodeId.get(makeCoordKey(coord));
    return id ? this.nodes.get(id) : undefined;
  }

  public getAllNodes(): WalkableNode[] {
    return Array.from(this.nodes.values());
  }

  public getSettledNodes(): WalkableNode[] {
    return Array.from(this.nodes.values()).filter((node) =>
      this.isNodeSettled(node)
    );
  }

  public getPhysicalEdgePairs(): Array<[WalkableNode, WalkableNode]> {
    return this.collectUniqueEdgePairs(this.physicalEdges);
  }

  public getIllusionEdgePairs(): Array<[WalkableNode, WalkableNode]> {
    return this.collectUniqueEdgePairs(this.illusionEdges);
  }

  private collectUniqueEdgePairs(
    adj: Map<string, Set<string>>
  ): Array<[WalkableNode, WalkableNode]> {
    const pairs: Array<[WalkableNode, WalkableNode]> = [];
    for (const [fromId, neighbors] of adj.entries()) {
      const fromNode = this.nodes.get(fromId);
      if (!fromNode) continue;

      for (const toId of neighbors) {
        if (fromId >= toId) continue;
        const toNode = this.nodes.get(toId);
        if (toNode) {
          pairs.push([fromNode, toNode]);
        }
      }
    }
    return pairs;
  }

  /**
   * 标准 BFS 寻路：返回包含起点和终点的 PathStep 序列；不可达时返回 null。
   */
  public findPath(
    startId: string,
    targetId: string,
    allowIllusionEdges = true
  ): PathStep[] | null {
    const startNode = this.nodes.get(startId);
    const targetNode = this.nodes.get(targetId);
    if (
      !startNode ||
      !targetNode ||
      !this.isNodeSettled(startNode) ||
      !this.isNodeSettled(targetNode)
    ) {
      return null;
    }

    if (startId === targetId) {
      return [{ node: startNode, edgeType: null }];
    }

    const queue: string[] = [startId];
    const visited = new Set<string>([startId]);
    const parent = new Map<string, { prevId: string; edgeType: EdgeType }>();

    let head = 0;
    while (head < queue.length) {
      const currentId = queue[head++];
      if (currentId === targetId) {
        return this.reconstructPath(startId, targetId, parent);
      }

      const neighborGroups: Array<{
        ids: Set<string> | undefined;
        type: EdgeType;
      }> = [{ ids: this.physicalEdges.get(currentId), type: 'physical' }];

      if (allowIllusionEdges) {
        neighborGroups.push({
          ids: this.illusionEdges.get(currentId),
          type: 'illusion',
        });
      }

      for (const group of neighborGroups) {
        if (!group.ids) continue;
        for (const nextId of group.ids) {
          if (visited.has(nextId)) continue;
          visited.add(nextId);
          parent.set(nextId, { prevId: currentId, edgeType: group.type });
          queue.push(nextId);
        }
      }
    }

    return null;
  }

  private reconstructPath(
    startId: string,
    targetId: string,
    parent: Map<string, { prevId: string; edgeType: EdgeType }>
  ): PathStep[] {
    const reversed: PathStep[] = [];
    let cursor: string | undefined = targetId;

    while (cursor && cursor !== startId) {
      const node = this.nodes.get(cursor);
      const link = parent.get(cursor);
      if (!node || !link) break;
      reversed.push({ node, edgeType: link.edgeType });
      cursor = link.prevId;
    }

    const startNode = this.nodes.get(startId);
    if (startNode) {
      reversed.push({ node: startNode, edgeType: null });
    }

    return reversed.reverse();
  }
}
