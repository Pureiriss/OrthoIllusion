import type {
  BlockDef,
  EdgeType,
  GridCoord,
  LevelData,
  PathStep,
  WalkableNode,
} from '../types/level';

const DIST_EPSILON = 1e-4;

export function makeCoordKey(coord: GridCoord): string {
  return `${coord.x},${coord.y},${coord.z}`;
}

/**
 * 维护可行走节点图、物理邻接边、视觉错位边以及标准 BFS 寻路。
 * 严格保持纯逻辑层，不依赖 Three.js 渲染对象。
 */
export class GraphManager {
  private readonly nodes = new Map<string, WalkableNode>();
  private readonly coordToNodeId = new Map<string, string>();
  private readonly physicalEdges = new Map<string, Set<string>>();
  private readonly illusionEdges = new Map<string, Set<string>>();

  /**
   * 根据关卡 JSON 重建静态节点图并自动计算物理相邻边。
   */
  public buildFromLevel(level: LevelData): void {
    this.nodes.clear();
    this.coordToNodeId.clear();
    this.physicalEdges.clear();
    this.illusionEdges.clear();

    for (const block of level.blocks) {
      this.registerStaticBlockNode(block);
    }

    this.rebuildPhysicalEdges();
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
    this.coordToNodeId.set(key, id);
    this.physicalEdges.set(id, new Set());
    this.illusionEdges.set(id, new Set());
  }

  /**
   * 自动计算物理相邻边：
   * 仅当两节点 3D 欧氏距离为 1 且高度差合法（平齐相邻，防止垂直堆叠方块误连通）时建边。
   */
  public rebuildPhysicalEdges(): void {
    for (const neighbors of this.physicalEdges.values()) {
      neighbors.clear();
    }

    const list = Array.from(this.nodes.values());
    for (let i = 0; i < list.length; i++) {
      const a = list[i];
      for (let j = i + 1; j < list.length; j++) {
        const b = list[j];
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

  /**
   * 替换当前所有视觉错位边（Phase 3 由 IllusionDetector 调用）。
   */
  public setIllusionEdges(pairs: ReadonlyArray<readonly [string, string]>): void {
    for (const neighbors of this.illusionEdges.values()) {
      neighbors.clear();
    }
    for (const [aId, bId] of pairs) {
      if (this.nodes.has(aId) && this.nodes.has(bId) && aId !== bId) {
        this.addUndirectedEdge(this.illusionEdges, aId, bId);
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
  public findPath(startId: string, targetId: string): PathStep[] | null {
    const startNode = this.nodes.get(startId);
    const targetNode = this.nodes.get(targetId);
    if (!startNode || !targetNode) {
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

      const neighborGroups: Array<{ ids: Set<string> | undefined; type: EdgeType }> = [
        { ids: this.physicalEdges.get(currentId), type: 'physical' },
        { ids: this.illusionEdges.get(currentId), type: 'illusion' },
      ];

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
