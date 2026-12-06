import { ipcRenderer } from "electron";

// 匯出 renderer 僅獲得主程序建立的工作通道，不暴露桌面 API 或任意 IPC。
ipcRenderer.on("export:job", (event, value: unknown) => {
  if (event.ports.length === 3)
    window.postMessage(
      { type: "lumabloom:export-job", value },
      "*",
      event.ports,
    );
});
