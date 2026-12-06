import { Injectable } from "@angular/core";
import type { OpenedDocument } from "../../../../shared/contracts/editor";
import { receiveDocument } from "../../../engine/jobs/document-port";
import {
  decodeImage,
  type DecodedImage,
} from "../../../engine/decode/decode-image";

/** 管理主程序授權文件與可釋放解碼來源，元件不讀取路徑或檔案。 */
@Injectable({ providedIn: "root" })
export class DocumentService {
  /** 解碼已授權來源位元組，不取得或接受本機檔案路徑。 */
  decode(bytes:Uint8Array<ArrayBuffer>,budget:number):Promise<DecodedImage>{return decodeImage(bytes,budget);}
  async open(): Promise<{
    document: OpenedDocument;
    source: DecodedImage;
  } | null> {
    if (!window.desktop?.openImage)
      throw new Error("桌面程式已更新，請重新啟動開發程序。");
    const opened = await window.desktop.openImage();
    if (!opened.ok) throw new Error(opened.error.message);
    if (!opened.value) return null;
    const document = opened.value;
    try {
      const bytes = await new Promise<Uint8Array<ArrayBuffer>>(
        (resolve, reject) => {
          const timer = setTimeout(
            () => finish(new Error("來源通道未就緒。")),
            60_000,
          );
          const listener = (event: MessageEvent<unknown>): void => {
            if (
              event.source !== window ||
              typeof event.data !== "object" ||
              event.data === null ||
              !("type" in event.data) ||
              event.data.type !== "lumabloom:document" ||
              !("id" in event.data) ||
              event.data.id !== document.id ||
              event.ports.length !== 1
            )
              return;
            clearTimeout(timer);
            window.removeEventListener("message", listener);
            void receiveDocument(event.ports[0]!, document.encodedBytes).then(
              resolve,
              reject,
            );
          };
          const finish = (error: Error): void => {
            clearTimeout(timer);
            window.removeEventListener("message", listener);
            reject(error);
          };
          window.addEventListener("message", listener);
          void window.desktop!.requestDocument(document.id).then(
            (result) => {
              if (!result.ok) finish(new Error(result.error.message));
            },
            () => finish(new Error("來源讀取失敗。")),
          );
        },
      );
      return {
        document,
        source: await decodeImage(bytes, document.resourceBudgetBytes),
      };
    } catch (error) {
      await window.desktop.closeDocument(document.id);
      throw error;
    }
  }
  async close(document: OpenedDocument, source: DecodedImage): Promise<void> {
    source.dispose();
    await window.desktop?.closeDocument(document.id);
  }
}
