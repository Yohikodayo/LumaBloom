import { open, type FileHandle } from "node:fs/promises";
import { randomUUID } from "node:crypto";
import { freemem, totalmem } from "node:os";
import type { OpenedDocument } from "../../shared/contracts/editor";

/** 私有來源路徑與已開啟檔案控制碼永遠留在主程序。 */
export interface RegisteredDocument extends OpenedDocument {
  readonly owner: number;
  readonly path: string;
  readonly handle: FileHandle;
  readonly modified: number;
}
export class DocumentRegistry {
  private readonly documents = new Map<string, RegisteredDocument>();
  /** 依目前記憶體提供工作預算，不作固定 MB／MP 匯入配額。 */
  async add(path: string, owner: number): Promise<RegisteredDocument> {
    if (
      [...this.documents.values()].filter(
        (document) => document.owner === owner,
      ).length >= 2
    )
      throw new Error("BUSY");
    const handle = await open(path, "r");
    try {
      const stat = await handle.stat();
      const budget = Math.floor(Math.min(totalmem() / 2, freemem() * 0.75));
      if (!stat.isFile() || !Number.isSafeInteger(stat.size) || stat.size < 8)
        throw new Error("INVALID_IMAGE");
      if (stat.size * 3 >= budget) throw new Error("RESOURCE_BUDGET_EXCEEDED");
      const header = Buffer.alloc(8);
      await handle.read(header, 0, 8, 0);
      if (
        !(header[0] === 255 && header[1] === 216) &&
        !header.equals(Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]))
      )
        throw new Error("INVALID_IMAGE");
      const document: RegisteredDocument = {
        id: randomUUID(),
        owner,
        path,
        handle,
        modified: stat.mtimeMs,
        encodedBytes: stat.size,
        resourceBudgetBytes: budget,
      };
      this.documents.set(document.id, document);
      return document;
    } catch (error) {
      await handle.close();
      throw error;
    }
  }
  get(id: string, owner: number): RegisteredDocument {
    const document = this.documents.get(id);
    if (!document || document.owner !== owner)
      throw new Error("UNKNOWN_DOCUMENT");
    return document;
  }
  async close(id: string, owner: number): Promise<void> {
    const document = this.get(id, owner);
    this.documents.delete(id);
    await document.handle.close();
  }
  async closeOwner(owner: number): Promise<void> {
    await Promise.allSettled(
      [...this.documents.values()]
        .filter((d) => d.owner === owner)
        .map((d) => this.close(d.id, owner)),
    );
  }
}
