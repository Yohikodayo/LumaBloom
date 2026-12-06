import { net, protocol } from "electron";
import { resolve, sep } from "node:path";
import { pathToFileURL } from "node:url";
import { randomBytes } from "node:crypto";
import { resolveAppResource } from "./policies";

/** 正式版僅供應 renderer 產物，不提供任意本機檔案存取。 */
export function registerAppProtocol(root: string): void {
  const resourceRoot = resolve(root);
  protocol.handle("app", async (request) => {
    const relative = resolveAppResource(request.url);
    if (request.method !== "GET" || relative === null)
      return new Response(null, { status: 403 });
    const target = resolve(resourceRoot, relative);
    if (!target.startsWith(resourceRoot + sep))
      return new Response(null, { status: 403 });
    try {
      const response = await net.fetch(pathToFileURL(target).href);
      const headers = new Headers(response.headers);
      const nonce = randomBytes(24).toString("base64");
      headers.set(
        "Content-Security-Policy",
        `default-src 'self'; script-src 'self'; style-src 'self' 'nonce-${nonce}'; img-src 'self' blob:; connect-src 'self'; worker-src 'self'; object-src 'none'; base-uri 'self'; frame-src 'none'; frame-ancestors 'none'; form-action 'none'`,
      );
      headers.set("X-Content-Type-Options", "nosniff");
      if (relative === "index.html") {
        // Angular 使用每次回應產生的 nonce 插入元件樣式；正式版不允許任意 inline style。
        const html = (await response.text()).replace(
          "<lumabloom-root>",
          `<lumabloom-root ngCspNonce="${nonce}">`,
        );
        headers.delete("content-length");
        return new Response(html, { status: response.status, headers });
      }
      return new Response(response.body, { status: response.status, headers });
    } catch {
      return new Response(null, { status: 404 });
    }
  });
}
