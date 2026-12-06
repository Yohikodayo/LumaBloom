import { describe, expect, it } from "vitest";
import {
  isAppInfo,
  isAppInfoRequest,
  parseAppInfoResult,
} from "../../shared/validation/desktop";

const info = {
  name: "LumaBloom",
  version: "0.0.0",
  electron: "39.8.10",
  chrome: "142.0.7444.0",
  platform: "darwin",
  architecture: "arm64",
};

describe("桌面契約", () => {
  it("只接受無參數呼叫，拒絕物件、路徑與超量資料", () => {
    expect(isAppInfoRequest([])).toBe(true);
    for (const args of [
      [undefined],
      [null],
      ["/tmp/private"],
      [{}],
      [new Uint8Array(1024 * 1024)],
    ]) {
      expect(isAppInfoRequest(args)).toBe(false);
    }
  });
  it("驗證版本、欄位與平台，不接受額外路徑", () => {
    expect(isAppInfo(info)).toBe(true);
    for (const value of [
      null,
      [],
      {},
      { ...info, path: "/private" },
      { ...info, platform: "other" },
      { ...info, version: "x".repeat(1000) },
      { ...info, chrome: null },
    ])
      expect(isAppInfo(value)).toBe(false);
  });
  it("解析成功資料並清理非預期回應", () => {
    expect(parseAppInfoResult({ ok: true, value: info })).toEqual({
      ok: true,
      value: info,
    });
    expect(
      parseAppInfoResult({ ok: true, value: { ...info, nodePath: "/private" } })
        .ok,
    ).toBe(false);
    expect(parseAppInfoResult(undefined).ok).toBe(false);
    expect(
      parseAppInfoResult({
        ok: false,
        error: { code: "INVALID_REQUEST", message: "/private/file" },
      }),
    ).toEqual({
      ok: false,
      error: { code: "INVALID_REQUEST", message: "桌面請求格式錯誤。" },
    });
  });
});
