import type { GridCoord, IllusionEdgeLink, LevelData, WalkableNode } from '../types/level';
import { makeCoordKey, type GraphManager } from './GraphManager';

/**
 * 第 3 关“错位回廊”的关卡状态机（纯逻辑，不依赖渲染对象）。
 * 负责记录金灯/回程/开门状态，按阶段过滤错位边，并驱动蓝桥折叠、金桥升起的过场动画。
 */
export class Corridor {
  /** 金灯是否已点亮；点亮后蓝桥收起、金桥解锁 */
  lit = false;
  /** 过场动画已播放时间（秒）；小于 1.5s 时处于 shifting */
  elapsed = 0;
  /** 过场期间两座桥都不参与寻路，避免旧布局接缝被提前使用 */
  get shifting(): boolean { return this.lit && this.elapsed < 1.5; }
  /** 当前可操作的桥：点灯前为蓝桥 bridge，点灯后为金桥 return */
  get activeBridge(): string { return this.lit ? 'return' : 'bridge'; }
  /** 回程接缝要求的相机方位角（度） */
  get returnAzimuth(): number { return this.def.returnAzimuth; }
  /** 回程接缝要求的相机俯仰角（度） */
  get returnElevation(): number { return this.def.returnElevation; }

  /**
   * 推进过场动画，返回蓝桥折叠与金桥升起的缓动进度（0~1）。
   * 蓝桥在 0~0.85s 内折叠，金桥延迟 0.35s 后在 1.5s 内升起到位。
   */
  advance(dt: number): { fold: number; lift: number } {
    this.elapsed = Math.min(1.5, this.elapsed + dt);
    const ease = (v: number) => {
      const t = Math.max(0, Math.min(1, v));
      return t * t * (3 - 2 * t);
    };
    return { fold: ease(this.elapsed / 0.85), lift: ease((this.elapsed - 0.35) / 1.15) };
  }

  /** 是否已跨过回程接缝 */
  returned = false;
  /** 门锁是否已解除（完成回程并到达终点后置 true） */
  open = false;
  /** 当前视角下去程接缝是否连通 */
  outbound = false;
  /** 当前视角下回程接缝是否连通 */
  inbound = false;

  constructor(private def: NonNullable<LevelData['corridor']>) {}

  /**
   * 按当前阶段筛选投影判定得到的错位边，并更新 outbound/inbound 标记。
   * 过场动画期间返回空数组；去程与回程分别按 outbound/inbound 的世界坐标对匹配。
   */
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

  /**
   * 角色每到达一个节点时推进回廊状态：
   * - 到达金灯坐标则点亮金灯；
   * - 点灯后从回程入边节点走到出边节点则标记 returned。
   */
  step(graph: GraphManager, from: string, node: WalkableNode): void {
    if (node.id === makeCoordKey(this.def.lamp)) this.lit = true;
    // 金桥旋转后节点ID仍是局部坐标，需要根据当前落位查找出口。
    if (this.lit && from === graph.getNodeAtCoord(this.def.inbound[0])?.id &&
        node.id === makeCoordKey(this.def.inbound[1])) this.returned = true;
  }

  /** 当前阶段对应的 HUD 状态文案 */
  get status(): string {
    if (this.shifting) return '金灯已亮 · 蓝桥收起，金桥升起';
    if (this.returned) return '已跨过回程接缝 · 前往红色圆环';
    if (this.lit) return this.inbound ? '回程接通 · 点击红色圆环' : '回程 · 寻找金桥的接缝';
    return this.outbound ? '去程接通 · 点击金灯' : '去程 · 寻找蓝桥的接缝';
  }
}
