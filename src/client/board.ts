import { MAX_POINTS_PER_MESSAGE } from "../shared/protocol.js";
import type { LiveStrokeMessage, Point, Stroke } from "../shared/protocol.js";

const LINE_WIDTH_RATIO = 0.007;
const FLUSH_INTERVAL_MS = 40;
const BACKGROUND = "#fdfbf5";

export interface BoardCallbacks {
  /** Called with a batch of new points while the local player draws. */
  onPoints(points: Point[], begin: boolean): void;
  /** Called when the local player lifts the pen. */
  onStrokeEnd(): void;
}

interface LiveStroke {
  color: string;
  points: Point[];
}

/** The shared drawing surface. Renders committed and in-progress strokes. */
export class Board {
  private readonly context: CanvasRenderingContext2D;
  private committed: Stroke[] = [];
  private readonly live = new Map<string, LiveStroke>();

  private drawingEnabled = false;
  private selfId = "";
  private selfColor = "#000";
  private pointerActive = false;
  private pending: Point[] = [];
  private beginSent = false;
  private flushTimer: number | null = null;

  constructor(
    private readonly canvas: HTMLCanvasElement,
    private readonly callbacks: BoardCallbacks,
  ) {
    const context = canvas.getContext("2d");
    if (context === null) {
      throw new Error("Canvas 2D context unavailable");
    }
    this.context = context;
    canvas.addEventListener("pointerdown", (e) => this.onPointerDown(e));
    canvas.addEventListener("pointermove", (e) => this.onPointerMove(e));
    canvas.addEventListener("pointerup", () => this.endStroke());
    canvas.addEventListener("pointercancel", () => this.endStroke());
    this.render();
  }

  /** Replaces committed strokes and drops any in-progress ones. */
  setStrokes(strokes: Stroke[]): void {
    this.committed = strokes;
    this.live.clear();
    this.render();
  }

  setIdentity(selfId: string, color: string): void {
    this.selfId = selfId;
    this.selfColor = color;
  }

  setDrawingEnabled(enabled: boolean): void {
    if (this.drawingEnabled && !enabled) {
      this.pointerActive = false;
      this.clearFlushTimer();
      this.pending = [];
    }
    this.drawingEnabled = enabled;
    this.canvas.classList.toggle("drawable", enabled);
  }

  applyLive(message: LiveStrokeMessage): void {
    this.appendLive(message.playerId, message.color, message.points, message.begin);
    this.render();
  }

  // ------------------------------------------------------------ pointer input

  private onPointerDown(event: PointerEvent): void {
    if (!this.drawingEnabled || this.pointerActive) {
      return;
    }
    event.preventDefault();
    this.canvas.setPointerCapture(event.pointerId);
    this.pointerActive = true;
    this.beginSent = false;
    this.pending = [this.toPoint(event)];
    this.appendLive(this.selfId, this.selfColor, this.pending, true);
    this.flush();
    this.flushTimer = window.setInterval(() => this.flush(), FLUSH_INTERVAL_MS);
    this.render();
  }

  private onPointerMove(event: PointerEvent): void {
    if (!this.pointerActive) {
      return;
    }
    const point = this.toPoint(event);
    this.pending.push(point);
    this.appendLive(this.selfId, this.selfColor, [point], false);
    this.render();
  }

  private endStroke(): void {
    if (!this.pointerActive) {
      return;
    }
    this.pointerActive = false;
    this.clearFlushTimer();
    this.flush();
    this.callbacks.onStrokeEnd();
  }

  private flush(): void {
    if (this.pending.length === 0 && this.beginSent) {
      return;
    }
    do {
      const chunk = this.pending.splice(0, MAX_POINTS_PER_MESSAGE);
      this.callbacks.onPoints(chunk, !this.beginSent);
      this.beginSent = true;
    } while (this.pending.length > 0);
  }

  private clearFlushTimer(): void {
    if (this.flushTimer !== null) {
      window.clearInterval(this.flushTimer);
      this.flushTimer = null;
    }
  }

  private toPoint(event: PointerEvent): Point {
    const rect = this.canvas.getBoundingClientRect();
    return {
      x: Math.min(1, Math.max(0, (event.clientX - rect.left) / rect.width)),
      y: Math.min(1, Math.max(0, (event.clientY - rect.top) / rect.height)),
    };
  }

  // ---------------------------------------------------------------- rendering

  private appendLive(playerId: string, color: string, points: Point[], begin: boolean): void {
    const existing = this.live.get(playerId);
    if (begin || existing === undefined) {
      this.live.set(playerId, { color, points: [...points] });
      return;
    }
    existing.points.push(...points);
  }

  private render(): void {
    const { width, height } = this.canvas;
    this.context.fillStyle = BACKGROUND;
    this.context.fillRect(0, 0, width, height);
    this.context.lineCap = "round";
    this.context.lineJoin = "round";
    this.context.lineWidth = width * LINE_WIDTH_RATIO;
    for (const stroke of this.committed) {
      this.drawStroke(stroke.color, stroke.points);
    }
    for (const stroke of this.live.values()) {
      this.drawStroke(stroke.color, stroke.points);
    }
  }

  private drawStroke(color: string, points: Point[]): void {
    const first = points[0];
    if (first === undefined) {
      return;
    }
    const { width, height } = this.canvas;
    this.context.strokeStyle = color;
    this.context.fillStyle = color;
    if (points.length === 1) {
      this.context.beginPath();
      this.context.arc(first.x * width, first.y * height, this.context.lineWidth / 2, 0, Math.PI * 2);
      this.context.fill();
      return;
    }
    this.context.beginPath();
    this.context.moveTo(first.x * width, first.y * height);
    for (const point of points.slice(1)) {
      this.context.lineTo(point.x * width, point.y * height);
    }
    this.context.stroke();
  }
}
