import {
  AfterViewInit,
  ChangeDetectionStrategy,
  ChangeDetectorRef,
  Component,
  ElementRef,
  EventEmitter,
  Input,
  OnChanges,
  OnDestroy,
  Output,
  ViewChild,
  inject,
} from "@angular/core";
import type { PreviewFrame } from "../../../core/rendering/preview.service";
import type { MaskStroke } from "../../../../../shared/contracts/editor";

/** 共用原圖座標視角的 2D 顯示與輸入；不操作 GPU 或檔案。 */
@Component({
  selector: "lumabloom-preview",
  standalone: true,
  changeDetection: ChangeDetectionStrategy.OnPush,
  templateUrl: "./preview-canvas.component.html",
  styleUrl: "./preview-canvas.component.scss",
})
export class PreviewCanvasComponent
  implements AfterViewInit, OnChanges, OnDestroy
{
  @Input() frame: PreviewFrame | null = null;
  @Input() mode: "effect" | "original" | "compare" = "effect";
  @Input() showOverlay = false;
  @Input() editing = false;
  @Input() picking = false;
  @Input() tool: "paint" | "erase" = "erase";
  @Input() radiusPx = 50;
  @Input() hardness = 0.5;
  @Output() stroke = new EventEmitter<MaskStroke>();
  @Output() draft = new EventEmitter<MaskStroke | null>();
  /** 只送出原圖座標，由文件服務讀取原始色彩，不取效果畫布或診斷疊色。 */
  @Output() picked = new EventEmitter<{ x: number; y: number }>();
  @ViewChild("canvas") private canvas!: ElementRef<HTMLCanvasElement>;
  private readonly change = inject(ChangeDetectorRef);
  private observer: ResizeObserver | undefined;
  private view = { scale: 1, x: 0, y: 0 };
  private dimensions = "";
  private fitting = true;
  private cursor: { x: number; y: number } | null = null;
  private gesture: {
    x: number;
    y: number;
    pan: boolean;
    points: { x: number; y: number }[];
    radius: number;
    hardness: number;
    tool: "paint" | "erase";
  } | null = null;
  compare = 0.5;
  comparing = false;
  space = false;
  percent = 100;
  ngAfterViewInit(): void {
    this.observer = new ResizeObserver(() => {
      if (this.fitting) this.fit();
      else this.draw();
    });
    this.observer.observe(this.canvas.nativeElement);
    this.fit();
  }
  ngOnChanges(): void {
    if (!this.canvas) return;
    const key = this.frame ? `${this.frame.width}:${this.frame.height}` : "";
    if (key !== this.dimensions) {
      this.dimensions = key;
      this.fit();
    } else this.draw();
  }
  ngOnDestroy(): void {
    this.observer?.disconnect();
  }
  fit(): void {
    if (!this.canvas || !this.frame) return;
    const { width, height } = this.canvas.nativeElement.getBoundingClientRect();
    const scale = Math.min(
      (width - 48) / this.frame.width,
      (height - 48) / this.frame.height,
    );
    this.view = {
      scale: Math.max(Number.EPSILON, scale),
      x: (width - this.frame.width * scale) / 2,
      y: (height - this.frame.height * scale) / 2,
    };
    this.fitting = true;
    this.draw();
  }
  zoom(factor: number, point?: { x: number; y: number }): void {
    if (!this.frame) return;
    const rect = this.canvas.nativeElement.getBoundingClientRect(),
      p = point ?? { x: rect.width / 2, y: rect.height / 2 };
    const scale = Math.min(32, Math.max(1e-10, this.view.scale * factor)),
      ratio = scale / this.view.scale;
    this.view = {
      scale,
      x: p.x - (p.x - this.view.x) * ratio,
      y: p.y - (p.y - this.view.y) * ratio,
    };
    this.fitting = false;
    this.draw();
  }
  wheel(event: WheelEvent): void {
    event.preventDefault();
    const rect = this.canvas.nativeElement.getBoundingClientRect();
    this.zoom(Math.exp(-event.deltaY * 0.001), {
      x: event.clientX - rect.left,
      y: event.clientY - rect.top,
    });
  }
  down(event: PointerEvent): void {
    if (!this.frame || event.button > 1) return;
    const p = this.imagePoint(event);
    if (this.picking && event.button === 0 && !event.altKey && !this.space) {
      if (p.x >= 0 && p.y >= 0 && p.x < this.frame.width && p.y < this.frame.height) this.picked.emit(p);
      event.preventDefault();
      return;
    }
    const brush =
      this.editing &&
      this.mode === "effect" &&
      event.button === 0 &&
      !event.altKey &&
      !this.space;
    if (
      brush &&
      (p.x < 0 || p.y < 0 || p.x > this.frame.width || p.y > this.frame.height)
    )
      return;
    this.canvas.nativeElement.setPointerCapture(event.pointerId);
    this.canvas.nativeElement.focus();
    event.preventDefault();
    this.gesture = {
      x: event.clientX,
      y: event.clientY,
      pan: !brush,
      points: brush ? [p] : [],
      radius: this.radiusPx,
      hardness: this.hardness,
      tool: this.tool,
    };
    if (brush) this.emitDraft();
  }
  move(event: PointerEvent): void {
    const rect = this.canvas.nativeElement.getBoundingClientRect();
    this.cursor = { x: event.clientX - rect.left, y: event.clientY - rect.top };
    if (this.editing && this.mode === "effect") this.draw();
    const gesture = this.gesture;
    if (!gesture) return;
    if (gesture.pan) {
      this.view.x += event.clientX - gesture.x;
      this.view.y += event.clientY - gesture.y;
      gesture.x = event.clientX;
      gesture.y = event.clientY;
      this.fitting = false;
      this.draw();
    } else if (this.frame) {
      const raw = this.imagePoint(event),
        p = {
          x: Math.max(0, Math.min(this.frame.width, raw.x)),
          y: Math.max(0, Math.min(this.frame.height, raw.y)),
        };
      const previous = gesture.points.at(-1)!;
      if (
        gesture.points.length < 10000 &&
        Math.hypot(p.x - previous.x, p.y - previous.y) >=
          Math.max(0.1, gesture.radius * 0.05)
      ) {
        gesture.points.push(p);
        this.emitDraft();
      }
    }
  }
  up(event: PointerEvent): void {
    if (!this.gesture) return;
    this.move(event);
    if (!this.gesture.pan) this.stroke.emit(this.currentStroke());
    this.gesture = null;
    this.draft.emit(null);
  }
  cancel(): void {
    this.gesture = null;
    this.draft.emit(null);
  }
  leave(): void {
    this.cursor = null;
    this.draw();
  }
  compareDown(event: PointerEvent): void {
    event.stopPropagation();
    event.preventDefault();
    this.comparing = true;
    (event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
    this.compareMove(event);
  }
  compareMove(event: PointerEvent): void {
    if (!this.comparing) return;
    const rect = this.canvas.nativeElement.getBoundingClientRect();
    this.setCompare((event.clientX - rect.left) / rect.width);
  }
  setCompare(value: number): void {
    this.compare = Math.max(0, Math.min(1, value));
    this.draw();
  }
  private emitDraft(): void {
    this.draft.emit(this.currentStroke());
  }
  private currentStroke(): MaskStroke {
    const g = this.gesture!;
    return {
      tool: g.tool,
      radiusPx: g.radius,
      hardness: g.hardness,
      points: [...g.points],
    };
  }
  private imagePoint(event: PointerEvent): { x: number; y: number } {
    const rect = this.canvas.nativeElement.getBoundingClientRect();
    return {
      x: (event.clientX - rect.left - this.view.x) / this.view.scale,
      y: (event.clientY - rect.top - this.view.y) / this.view.scale,
    };
  }
  private draw(): void {
    const canvas = this.canvas.nativeElement,
      rect = canvas.getBoundingClientRect(),
      dpr = window.devicePixelRatio || 1;
    const width = Math.max(1, Math.round(rect.width * dpr)),
      height = Math.max(1, Math.round(rect.height * dpr));
    if (canvas.width !== width) canvas.width = width;
    if (canvas.height !== height) canvas.height = height;
    const context = canvas.getContext("2d", { colorSpace: "srgb" })!;
    context.setTransform(1, 0, 0, 1, 0, 0);
    context.clearRect(0, 0, canvas.width, canvas.height);
    const frame = this.frame;
    if (!frame) return;
    const paint = (source: OffscreenCanvas): void => {
      context.setTransform(
        dpr * this.view.scale,
        0,
        0,
        dpr * this.view.scale,
        dpr * this.view.x,
        dpr * this.view.y,
      );
      context.drawImage(source, 0, 0, frame.width, frame.height);
    };
    paint(
      this.mode === "original" || this.mode === "compare"
        ? frame.original
        : frame.effect,
    );
    if (this.mode === "compare") {
      context.setTransform(dpr, 0, 0, dpr, 0, 0);
      context.save();
      context.beginPath();
      context.rect(
        rect.width * this.compare,
        0,
        rect.width * (1 - this.compare),
        rect.height,
      );
      context.clip();
      paint(frame.effect);
      context.restore();
    }
    if (this.mode === "effect" && this.showOverlay) paint(frame.overlay);
    if (this.cursor && this.editing && this.mode === "effect") {
      context.setTransform(dpr, 0, 0, dpr, 0, 0);
      context.beginPath();
      context.arc(
        this.cursor.x,
        this.cursor.y,
        this.radiusPx * this.view.scale,
        0,
        Math.PI * 2,
      );
      context.lineWidth = 2;
      context.strokeStyle = "#101217";
      context.stroke();
      context.lineWidth = 1;
      context.strokeStyle = "#ffffff";
      context.stroke();
    }
    this.percent = Math.round(this.view.scale * 10000) / 100;
    this.change.markForCheck();
  }
}
