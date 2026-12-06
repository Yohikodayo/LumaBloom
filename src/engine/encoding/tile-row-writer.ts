import { EngineError } from "../errors";
import type { RenderTile } from "../tiles/tile-planner";

/** 按橫列順序接收有效區塊，合成有限高度頻帶，再逐列以背壓交給編碼端。 */
export class TileRowWriter {
  private band = new Uint8Array(0);
  private nextX = 0;
  private nextY = 0;
  private bandHeight = 0;
  private sequence = 0;
  constructor(private readonly width: number, private readonly height: number, private readonly onRow: (row: Uint8Array<ArrayBuffer>, sequence: number) => Promise<void>) {}
  async write(tile: RenderTile, pixels: Uint8ClampedArray): Promise<void> {
    const rect = tile.output;
    if (rect.x !== this.nextX || rect.y !== this.nextY || rect.width < 1 || rect.height < 1 || rect.x + rect.width > this.width || rect.y + rect.height > this.height || pixels.length !== rect.width * rect.height * 4) throw new EngineError("INVALID_IMAGE");
    if (this.nextX === 0) { this.bandHeight = rect.height; this.band = new Uint8Array(this.width * rect.height * 4); }
    if (rect.height !== this.bandHeight) throw new EngineError("INVALID_IMAGE");
    for (let y = 0; y < rect.height; y++) this.band.set(pixels.subarray(y * rect.width * 4, (y + 1) * rect.width * 4), (y * this.width + rect.x) * 4);
    this.nextX += rect.width;
    if (this.nextX !== this.width) return;
    for (let y = 0; y < this.bandHeight; y++) await this.onRow(this.band.slice(y * this.width * 4, (y + 1) * this.width * 4), this.sequence++);
    this.nextY += this.bandHeight; this.nextX = 0; this.band = new Uint8Array(0);
  }
  /** 不允許缺少末列／末塊的部分結果被當成成功成品。 */
  finish(): void { if (this.nextX !== 0 || this.nextY !== this.height || this.sequence !== this.height) throw new EngineError("INVALID_IMAGE"); }
}
