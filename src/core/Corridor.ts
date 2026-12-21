import type { GridCoord, IllusionEdgeLink, LevelData, WalkableNode } from '../types/level';
import { makeCoordKey, type GraphManager } from './GraphManager';

// 门锁独立于投影连接。旋转视角只改变接缝，不清空已经走过的路线。
export class Corridor {
  lit = false;
  // 过场时间跟随关卡实例，重置或切关时自动丢弃。
  elapsed = 0;
  get shifting(): boolean { return this.lit && this.elapsed < 1.5; }
  get activeBridge(): string { return this.lit ? 'return' : 'bridge'; }
  get returnAzimuth(): number { return this.def.returnAzimuth; }
  get returnElevation(): number { return this.def.returnElevation; }

  advance(dt: number): { fold: number; lift: number } {
    this.elapsed = Math.min(1.5, this.elapsed + dt);
    const ease = (v: number) => {
      const t = Math.max(0, Math.min(1, v));
      return t * t * (3 - 2 * t);
    };
    return { fold: ease(this.elapsed / 0.85), lift: ease((this.elapsed - 0.35) / 1.15) };
  }

  returned = false;
  open = false;
  outbound = false;
  inbound = false;

  constructor(private def: NonNullable<LevelData['corridor']>) {}

  filter(graph: GraphManager, links: IllusionEdgeLink[]): IllusionEdgeLink[] {
    // 90°与270°对应不同的桥端ID，按落位后的世界坐标匹配。
    const matches = (link: IllusionEdgeLink, pair: GridCoord[]) => {
      const a = graph.getNodeAtCoord(pair[0])?.id;
      const b = graph.getNodeAtCoord(pair[1])?.id;
      return (a === link.fromId && b === link.toId) || (a === link.toId && b === link.fromId);
    };
    const pair = this.lit ? this.def.inbound : this.def.outbound;
    const valid = this.shifting ? [] : links.filter(link => matches(link, pair));
    this.outbound = !this.lit && valid.length > 0;
    this.inbound = this.lit && valid.length > 0;
    return valid;
  }

  step(graph: GraphManager, from: string, node: WalkableNode): void {
    if (node.id === makeCoordKey(this.def.lamp)) this.lit = true;
    // 金桥旋转后节点ID仍是局部坐标，需要根据当前落位查找出口。
    if (this.lit && from === graph.getNodeAtCoord(this.def.inbound[0])?.id &&
        node.id === makeCoordKey(this.def.inbound[1])) this.returned = true;
  }

  get status(): string {
    if (this.shifting) return '金灯已亮 · 蓝桥收起，金桥升起';
    if (this.returned) return '已跨过回程接缝 · 前往红色圆环';
    if (this.lit) return this.inbound ? '回程接通 · 点击红色圆环' : '回程 · 寻找金桥的接缝';
    return this.outbound ? '去程接通 · 点击金灯' : '去程 · 寻找蓝桥的接缝';
  }
}
