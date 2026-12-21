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

/**
 * 纯逻辑图管理模块（不依赖 Three.js 渲染对象）。
 * 职责：
 * 1. 将关卡方块与机关注册为整数网格节点；
 * 2. 自动计算同层、单位距离的物理邻接边；
 * 3. 保存 IllusionDetector 输出的错位边；
 * 4. 提供标准 BFS 最短路径查询。
 */

/** 物理邻接判定的浮点容差（坐标均为整数，容差仅用于浮点比较安全） */
const DIST_EPSILON = 1e-4;

/** 将整数网格坐标编码为 `x,y,z` 字符串键，用作 Map 索引与节点默认 id */
export function makeCoordKey(coord: GridCoord): string {
  return `${coord.x},${coord.y},${coord.z}`;
}

/**
 * 将任意角度归一化为 0~3 个四分之一圈（正负角均可）。
 * 使用 Math.round 保证机关只会落在 90° 倍数状态。
 */
export function normalizeQuarterTurns(angleDeg: number): number {
  const turns = Math.round(angleDeg / 90);
  return ((turns % 4) + 4) % 4;
}

/** 将角度归一化为 0/90/180/270 度，用于规则比对与逻辑状态同步 */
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

/**
 * 机关在逻辑层的运行时状态。
 * settled=false 表示机关处于旋转/吸附动画中，此时节点不参与建边与寻路。
 */
interface MechanismState {
  def: MechanismDef;
  /** 当前已提交的逻辑角度（90° 倍数） */
  angleDeg: number;
  /** 是否已吸附静止 */
  settled: boolean;
}

/**
 * 维护可行走节点图、物理邻接边、视觉错位边以及标准 BFS 寻路。
 * 严格保持纯逻辑层，不依赖 Three.js 渲染对象。
 */
export class GraphManager {
  /** 第 3 关的门锁：禁用起点与终点之间的一步物理捷径，完成回程后解除 */
  private gate: [string, string] | null = null;

  /** 解除起点/终点门锁并重建物理邻接边（第 3 关完成回程后调用） */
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
    // 带 corridor 配置的关卡启用门锁：先阻断起点与终点之间的直接物理边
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

  /**
   * 注册静态方块节点。
   * 不可行走方块与装饰方块直接跳过；默认节点 id 为坐标字符串。
   */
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

  /**
   * 注册机关方块节点。
   * 保存局部坐标与所属机关，世界坐标由初始角度计算；默认 id 为 `机关id:x,y,z`。
   */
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

  /** 由机关局部坐标与旋转角计算世界整数坐标：pivot + 旋转后局部偏移 */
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

  /** 获取机关当前已提交的逻辑角度（度） */
  public getMechanismAngleDeg(mechanismId: string): number {
    return this.mechanisms.get(mechanismId)?.angleDeg ?? 0;
  }

  /** 查询机关是否已吸附静止；未知机关默认视为静止 */
  public isMechanismSettled(mechanismId: string): boolean {
    return this.mechanisms.get(mechanismId)?.settled ?? true;
  }

  /** 静态节点恒为已吸附；机关节点跟随所属机关的吸附状态 */
  public isNodeSettled(node: WalkableNode): boolean {
    return !node.mechanismId || this.isMechanismSettled(node.mechanismId);
  }

  /**
   * 重建“坐标 -> 节点 id”索引与全部物理邻接边。
   * 仅已吸附节点参与，避免机关旋转过程中出现临时错误坐标。
   */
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

    // 无向图两两判定：节点数很小（单关约 30 个），O(n²) 足够
    for (let i = 0; i < activeNodes.length; i++) {
      const a = activeNodes[i];
      for (let j = i + 1; j < activeNodes.length; j++) {
        const b = activeNodes[j];
        // 每次机关落位都会重建物理边，不能只在初次加载时删边。
        // 门锁生效期间跳过起点/终点之间的边，避免一步绕过关卡流程。
        if (this.gate?.includes(a.id) && this.gate.includes(b.id)) continue;
        if (this.isPhysicallyAdjacent(a, b)) {
          this.addUndirectedEdge(this.physicalEdges, a.id, b.id);
        }
      }
    }
  }

  /**
   * 物理邻接条件：两节点顶面中心 3D 距离为 1，且位于同一高度层。
   * 因此不允许直接上下攀爬，跨层只能通过机关旋转或视觉错位边。
   */
  private isPhysicallyAdjacent(a: WalkableNode, b: WalkableNode): boolean {
    const dx = b.worldPos.x - a.worldPos.x;
    const dy = b.worldPos.y - a.worldPos.y;
    const dz = b.worldPos.z - a.worldPos.z;

    const euclideanDist = Math.hypot(dx, dy, dz);
    const isUnitDistance = Math.abs(euclideanDist - 1) < DIST_EPSILON;
    const isValidHeightDiff = Math.abs(dy) < DIST_EPSILON;

    return isUnitDistance && isValidHeightDiff;
  }

  /** 查询两节点之间是否已存在物理边（错位边去重依据） */
  public hasPhysicalEdge(aId: string, bId: string): boolean {
    return this.physicalEdges.get(aId)?.has(bId) ?? false;
  }

  /**
   * 替换当前所有视觉错位边（由 IllusionDetector 调用）。
   * 写入前再次校验：节点存在、非自环、双方已吸附、且不与物理边重复。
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

  /** 向邻接表写入一条无向边（双方各加入对方） */
  private addUndirectedEdge(
    adj: Map<string, Set<string>>,
    aId: string,
    bId: string
  ): void {
    adj.get(aId)?.add(bId);
    adj.get(bId)?.add(aId);
  }

  /** 按 id 查询节点 */
  public getNode(id: string): WalkableNode | undefined {
    return this.nodes.get(id);
  }

  /** 按世界整数坐标查询已吸附节点 */
  public getNodeAtCoord(coord: GridCoord): WalkableNode | undefined {
    const id = this.coordToNodeId.get(makeCoordKey(coord));
    return id ? this.nodes.get(id) : undefined;
  }

  /** 返回全部已注册节点（含未吸附的机关节点） */
  public getAllNodes(): WalkableNode[] {
    return Array.from(this.nodes.values());
  }

  /** 返回当前可参与建边/寻路/投影判定的已吸附节点 */
  public getSettledNodes(): WalkableNode[] {
    return Array.from(this.nodes.values()).filter((node) =>
      this.isNodeSettled(node)
    );
  }

  /** 返回去重后的物理边对，供调试图与接缝发光使用 */
  public getPhysicalEdgePairs(): Array<[WalkableNode, WalkableNode]> {
    return this.collectUniqueEdgePairs(this.physicalEdges);
  }

  /** 返回去重后的错位边对，供 HUD 计数、调试图与接缝发光使用 */
  public getIllusionEdgePairs(): Array<[WalkableNode, WalkableNode]> {
    return this.collectUniqueEdgePairs(this.illusionEdges);
  }

  /**
   * 将双向邻接表收集为无向边对。
   * 通过 `fromId >= toId` 只保留一侧，避免 (a,b) 与 (b,a) 重复。
   */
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

    // 数组 + head 指针模拟队列，避免 Array.shift() 的 O(n) 搬移
    const queue: string[] = [startId];
    const visited = new Set<string>([startId]);
    // parent 记录每个节点的前驱及到达该节点所用的边类型
    const parent = new Map<string, { prevId: string; edgeType: EdgeType }>();

    let head = 0;
    while (head < queue.length) {
      const currentId = queue[head++];
      if (currentId === targetId) {
        return this.reconstructPath(startId, targetId, parent);
      }

      // 同一层扩展时先物理边后错位边：同长度路径优先走物理边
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

  /**
   * 根据 BFS 的 parent 表从终点回溯到起点。
   * 每步记录“到达该节点的边类型”，起点为 null，最后反转为正向路径。
   */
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
