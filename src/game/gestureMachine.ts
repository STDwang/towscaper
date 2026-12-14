/**
 * 统一指针与触屏手势状态机（移植自 littlecity.io src/ui/gestures.ts，纯逻辑无 DOM 依赖）：
 * - 清晰区分：单指/左键轻点筑屋、右键或长按拆除、拖拽旋转视角、Shift+左键连续涂抹铺设、双指捏合缩放平移；
 * - 防止桌面拖拽误触建块与触屏双指缩放结束时残留单指误建。
 */

export const CLICK_SLOP_PX = 6;
export const LONG_PRESS_MS = 420;

export type GestureMode = 'idle' | 'pending' | 'orbit' | 'paint' | 'raise' | 'pinch';

export interface ActivePointer {
  id: number;
  x: number;
  y: number;
  startX: number;
  startY: number;
  button: number;
  shiftKey: boolean;
  canRaise: boolean;
  pointerType: string;
  downAtMs: number;
}

export type GestureEvent =
  | { type: 'tap_build'; x: number; y: number }
  | { type: 'tap_demolish'; x: number; y: number }
  | { type: 'paint_start'; x: number; y: number }
  | { type: 'paint_move'; x: number; y: number }
  | { type: 'paint_end' }
  | { type: 'raise_start'; x: number; y: number }
  | { type: 'raise_move'; x: number; y: number; totalDy: number }
  | { type: 'raise_end' }
  | { type: 'orbit_move'; dx: number; dy: number }
  | { type: 'pinch'; scaleFactor: number; panDx: number; panDy: number };

export class GestureStateMachine {
  private pointers = new Map<number, ActivePointer>();
  private mode: GestureMode = 'idle';
  private lastPinchDist = 0;
  private lastPinchCenter: { x: number; y: number } | null = null;
  private longPressTriggered = false;

  public getMode(): GestureMode {
    return this.mode;
  }

  public getPointerCount(): number {
    return this.pointers.size;
  }

  public onPointerDown(input: {
    id: number;
    x: number;
    y: number;
    button: number;
    shiftKey: boolean;
    pointerType: string;
    nowMs: number;
    canRaise?: boolean;
  }): GestureEvent[] {
    const ptr: ActivePointer = {
      id: input.id,
      x: input.x,
      y: input.y,
      startX: input.x,
      startY: input.y,
      button: input.button,
      shiftKey: input.shiftKey,
      canRaise: Boolean(input.canRaise),
      pointerType: input.pointerType,
      downAtMs: input.nowMs,
    };
    this.pointers.set(input.id, ptr);

    if (this.pointers.size >= 2) {
      const prevMode = this.mode;
      this.mode = 'pinch';
      this.longPressTriggered = false;
      this.syncPinchReference();
      if (prevMode === 'paint') return [{ type: 'paint_end' }];
      if (prevMode === 'raise') return [{ type: 'raise_end' }];
      return [];
    }

    this.longPressTriggered = false;
    if (input.button === 0 && input.shiftKey) {
      this.mode = 'paint';
      return [{ type: 'paint_start', x: input.x, y: input.y }];
    }

    this.mode = 'pending';
    return [];
  }

  public onPointerMove(input: { id: number; x: number; y: number }): GestureEvent[] {
    const ptr = this.pointers.get(input.id);
    if (!ptr) return [];

    const dx = input.x - ptr.x;
    const dy = input.y - ptr.y;
    ptr.x = input.x;
    ptr.y = input.y;

    if (this.mode === 'pinch' && this.pointers.size >= 2) {
      const pair = Array.from(this.pointers.values()).slice(0, 2);
      const a = pair[0]!;
      const b = pair[1]!;
      const dist = Math.max(1, Math.hypot(b.x - a.x, b.y - a.y));
      const cx = (a.x + b.x) * 0.5;
      const cy = (a.y + b.y) * 0.5;
      const prevDist = this.lastPinchDist || dist;
      const prevCenter = this.lastPinchCenter ?? { x: cx, y: cy };
      this.lastPinchDist = dist;
      this.lastPinchCenter = { x: cx, y: cy };
      return [
        {
          type: 'pinch',
          scaleFactor: dist / prevDist,
          panDx: cx - prevCenter.x,
          panDy: cy - prevCenter.y,
        },
      ];
    }

    if (this.mode === 'paint') {
      return [{ type: 'paint_move', x: input.x, y: input.y }];
    }

    if (this.mode === 'raise') {
      return [{ type: 'raise_move', x: input.x, y: input.y, totalDy: input.y - ptr.startY }];
    }

    if (this.mode === 'pending') {
      const totalDx = ptr.x - ptr.startX;
      const totalDy = ptr.y - ptr.startY;
      const travel = Math.hypot(totalDx, totalDy);
      if (travel >= CLICK_SLOP_PX) {
        if (ptr.canRaise && ptr.button === 0 && Math.abs(totalDy) >= Math.abs(totalDx) * 1.15) {
          this.mode = 'raise';
          return [
            { type: 'raise_start', x: ptr.startX, y: ptr.startY },
            { type: 'raise_move', x: ptr.x, y: ptr.y, totalDy },
          ];
        }
        this.mode = 'orbit';
        return [{ type: 'orbit_move', dx, dy }];
      }
      return [];
    }

    if (this.mode === 'orbit') {
      return [{ type: 'orbit_move', dx, dy }];
    }

    return [];
  }

  /**
   * 轮询触屏长按拆除（在 pending 状态下保持不动超过 LONG_PRESS_MS 即触发）。
   */
  public checkLongPress(nowMs: number): GestureEvent[] {
    if (this.mode !== 'pending' || this.longPressTriggered || this.pointers.size !== 1) return [];
    const ptr = Array.from(this.pointers.values())[0]!;
    if (ptr.pointerType !== 'touch') return [];
    if (nowMs - ptr.downAtMs < LONG_PRESS_MS) return [];
    const travel = Math.hypot(ptr.x - ptr.startX, ptr.y - ptr.startY);
    if (travel >= CLICK_SLOP_PX) return [];
    this.longPressTriggered = true;
    this.mode = 'orbit'; // 抬手时不再触发轻点筑屋
    return [{ type: 'tap_demolish', x: ptr.x, y: ptr.y }];
  }

  public onPointerUp(input: { id: number; x: number; y: number }): GestureEvent[] {
    const ptr = this.pointers.get(input.id);
    if (!ptr) return [];
    this.pointers.delete(input.id);

    const events: GestureEvent[] = [];
    if (this.mode === 'paint') {
      events.push({ type: 'paint_end' });
    } else if (this.mode === 'raise') {
      events.push({ type: 'raise_end' });
    } else if (this.mode === 'pending' && !this.longPressTriggered) {
      if (ptr.button === 2) {
        events.push({ type: 'tap_demolish', x: input.x, y: input.y });
      } else if (ptr.button === 0) {
        events.push({ type: 'tap_build', x: input.x, y: input.y });
      }
    }

    if (this.pointers.size === 0) {
      this.mode = 'idle';
      this.lastPinchDist = 0;
      this.lastPinchCenter = null;
      this.longPressTriggered = false;
    } else if (this.pointers.size === 1 && this.mode === 'pinch') {
      // 双指刚抬起一根手指：保持 orbit 避免误触发单指轻点筑屋
      this.mode = 'orbit';
      this.lastPinchDist = 0;
      this.lastPinchCenter = null;
    }

    return events;
  }

  public reset(): void {
    this.pointers.clear();
    this.mode = 'idle';
    this.lastPinchDist = 0;
    this.lastPinchCenter = null;
    this.longPressTriggered = false;
  }

  private syncPinchReference(): void {
    const pair = Array.from(this.pointers.values()).slice(0, 2);
    if (pair.length < 2) return;
    const a = pair[0]!;
    const b = pair[1]!;
    this.lastPinchDist = Math.max(1, Math.hypot(b.x - a.x, b.y - a.y));
    this.lastPinchCenter = { x: (a.x + b.x) * 0.5, y: (a.y + b.y) * 0.5 };
  }
}
