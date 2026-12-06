import { open, rename, unlink, type FileHandle } from "node:fs/promises";
import { dirname, join } from "node:path";

/** 目的地旁的排他暫存檔；完整寫入及 fsync 後才原子替換，失敗／取消保護既有目的檔。 */
export class AtomicOutput {
  private handle: FileHandle | null = null;
  private writing: Promise<void> | null = null;
  private committed = false;
  private owned = false;
  private readonly temporary: string;
  constructor(
    private readonly target: string,
    id: string,
  ) {
    this.temporary = join(dirname(target), ".lumabloom-" + id + ".tmp");
  }
  async open(): Promise<void> {
    this.handle = await open(this.temporary, "wx", 0o600);
    this.owned = true;
  }
  async write(bytes: Uint8Array, signal?: AbortSignal): Promise<void> {
    if (!this.handle || this.writing) throw new Error("WRITE_BUSY");
    const handle = this.handle;
    const work = (async () => {
      for (let offset = 0; offset < bytes.length;) {
        if (signal?.aborted) throw new Error("CANCELLED");
        const { bytesWritten } = await handle.write(
          bytes,
          offset,
          bytes.length - offset,
        );
        if (bytesWritten === 0) throw new Error("WRITE_FAILED");
        offset += bytesWritten;
      }
    })();
    this.writing = work;
    try {
      await work;
    } finally {
      this.writing = null;
    }
  }
  async commit(signal?: AbortSignal): Promise<void> {
    if (!this.handle || this.writing || signal?.aborted)
      throw new Error("CANCELLED");
    await this.handle.sync();
    await this.handle.close();
    this.handle = null;
    if (signal?.aborted) throw new Error("CANCELLED");
    await rename(this.temporary, this.target);
    this.committed = true;
  }
  async dispose(): Promise<void> {
    await this.writing?.catch(() => {});
    await this.handle?.close();
    this.handle = null;
    if (this.owned && !this.committed)
      await unlink(this.temporary).catch((error: unknown) => {
        if (!(
          error instanceof Error &&
          "code" in error &&
          error.code === "ENOENT"
        ))
          throw error;
      });
  }
}
