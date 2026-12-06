import { describe, expect, it } from "vitest";
import {
  APPLICATION_URL,
  DEVELOPMENT_URL,
  isTrustedPage,
  resolveAppResource,
} from "../../electron/security/policies";

describe("桌面安全政策", () => {
  it("精確比對 IPC 入口並隔離開發模式", () => {
    expect(isTrustedPage(APPLICATION_URL, false)).toBe(true);
    expect(isTrustedPage(DEVELOPMENT_URL, true)).toBe(true);
    for (const url of [
      DEVELOPMENT_URL,
      "app://evil/index.html",
      APPLICATION_URL + "?redirect=1",
      "https://lumabloom/index.html",
      "about:blank",
    ]) {
      expect(isTrustedPage(url, false)).toBe(false);
    }
    expect(isTrustedPage(APPLICATION_URL, true)).toBe(false);
  });
  it("本機協定僅接受允許的資源與 origin", () => {
    expect(resolveAppResource(APPLICATION_URL)).toBe("index.html");
    expect(resolveAppResource("app://lumabloom/chunk-123.js")).toBe(
      "chunk-123.js",
    );
    for (const url of [
      "file:///etc/passwd",
      "app://evil/main.js",
      "app://lumabloom/.env",
      "app://lumabloom/%2e%2e%2fsecret.js",
      "app://lumabloom/a%5cb.js",
      "app://lumabloom/%00.js",
      "app://lumabloom/package.json",
      "app://lumabloom/main.js?path=secret",
      "app://user@lumabloom/main.js",
      "app://lumabloom:123/main.js",
    ]) {
      expect(resolveAppResource(url)).toBeNull();
    }
  });
});
