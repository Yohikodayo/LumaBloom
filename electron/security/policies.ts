/** 開發 UI 僅接受固定 loopback 網址，禁止任意環境變數指定遠端站台。 */
export const DEVELOPMENT_URL = "http://127.0.0.1:4200/";
export const APPLICATION_URL = "app://lumabloom/index.html";

/** 限制 IPC 來源為主 frame 的精確入口 URL，拒絕子頁面與相似網域。 */
export function isTrustedPage(url: string, development: boolean): boolean {
  return url === (development ? DEVELOPMENT_URL : APPLICATION_URL);
}

/** 解出受控資源相對路徑；拒絕目錄穿越、編碼分隔符與其他 origin。 */
export function resolveAppResource(rawUrl: string): string | null {
  try {
    const url = new URL(rawUrl);
    if (
      url.protocol !== "app:" ||
      url.hostname !== "lumabloom" ||
      url.port ||
      url.username ||
      url.password ||
      url.search
    )
      return null;
    const path = decodeURIComponent(url.pathname);
    if (
      path.includes("\\") ||
      path.includes("\0") ||
      /%2f|%5c/i.test(url.pathname)
    )
      return null;
    const parts = path.split("/").filter(Boolean);
    if (
      parts.some(
        (part) => part === ".." || part === "." || part.startsWith("."),
      )
    )
      return null;
    if (parts.length === 0) return "index.html";
    if (!/\.(?:html|js|css|map|glsl|wasm|png|svg|ico|woff2)$/.test(path))
      return null;
    return parts.join("/");
  } catch {
    return null;
  }
}
