import { afterEach, describe, expect, it } from "vitest";
import {
  mkdir,
  mkdtemp,
  readFile,
  readdir,
  rm,
  unlink,
  writeFile,
} from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import { AtomicOutput } from "../../electron/services/atomic-output";
import { PresetService } from "../../electron/services/preset.service";
import { DocumentRegistry } from "../../electron/services/document-registry";
import { defaultEffects } from "../../shared/defaults/effects";
import { pngFixture } from "../helpers/encoded-fixtures";

const roots: string[] = [];
async function directory(): Promise<string> {
  const root = await mkdtemp(join(tmpdir(), "lumabloom-test-"));
  roots.push(root);
  return root;
}
afterEach(async () => {
  await Promise.all(
    roots.splice(0).map((root) => rm(root, { recursive: true, force: true })),
  );
});
describe("受控檔案與預設集", () => {
  it("暫存清理失敗會向上回報，不假裝取消已清理完成", async () => {
    const root = await directory(),
      id = randomUUID(),
      target = join(root, "out.png");
    await writeFile(target, "existing");
    const output = new AtomicOutput(target, id);
    await output.open();
    const temporary = join(root, ".lumabloom-" + id + ".tmp");
    await unlink(temporary);
    await mkdir(temporary);
    await expect(output.dispose()).rejects.toThrow();
    expect(await readFile(target, "utf8")).toBe("existing");
  });
  it("成功才原子替換目的檔，寫入過程保留既有內容", async () => {
    const root = await directory(),
      target = join(root, "out.png");
    await writeFile(target, "existing");
    const output = new AtomicOutput(target, randomUUID());
    await output.open();
    await output.write(new TextEncoder().encode("finished"));
    expect(await readFile(target, "utf8")).toBe("existing");
    await output.commit();
    await output.dispose();
    expect(await readFile(target, "utf8")).toBe("finished");
    expect(await readdir(root)).toEqual(["out.png"]);
  });
  it("取消後不替換既有目的檔並清除暫存", async () => {
    const root = await directory(),
      target = join(root, "out.png");
    await writeFile(target, "existing");
    const output = new AtomicOutput(target, randomUUID());
    await output.open();
    await output.write(new Uint8Array([1, 2, 3]));
    const abort = new AbortController();
    abort.abort();
    await expect(output.commit(abort.signal)).rejects.toThrow("CANCELLED");
    await output.dispose();
    expect(await readFile(target, "utf8")).toBe("existing");
    expect(await readdir(root)).toEqual(["out.png"]);
  });
  it("寫入或替換失敗後可清理且不回報成功", async () => {
    const root = await directory(),
      target = join(root, "out.png");
    const output = new AtomicOutput(target, randomUUID());
    await expect(output.write(new Uint8Array(1))).rejects.toThrow();
    await output.open();
    await output.write(new Uint8Array([1]));
    const abort = new AbortController();
    abort.abort();
    await expect(
      output.write(new Uint8Array([2]), abort.signal),
    ).rejects.toThrow("CANCELLED");
    await output.dispose();
    expect(await readdir(root)).toEqual([]);
  });
  it("文件 ID 綁定擁有者，未知 ID 與關閉後控制碼皆被拒絕", async () => {
    const root = await directory(),
      source = join(root, "source.png");
    await writeFile(source, pngFixture());
    const registry = new DocumentRegistry(),
      document = await registry.add(source, 12);
    expect(registry.get(document.id, 12)).toBe(document);
    expect(() => registry.get(document.id, 13)).toThrow("UNKNOWN_DOCUMENT");
    expect(() => registry.get(randomUUID(), 12)).toThrow("UNKNOWN_DOCUMENT");
    await registry.closeOwner(12);
    expect(() => registry.get(document.id, 12)).toThrow("UNKNOWN_DOCUMENT");
  });
  it("預設跨服務實例保存、不攜帶路徑且保護內建預設", async () => {
    const root = await directory(),
      service = new PresetService(root);
    await service.save("../display-name", defaultEffects());
    const items = await new PresetService(root).list();
    expect(items.filter(p => !p.builtin)).toHaveLength(1);
    expect(items[0]!.builtin).toBe(true);
    const user = items.find((p) => !p.builtin)!;
    expect(user.name).toBe("../display-name");
    expect(await readdir(root)).toEqual([user.id + ".json"]);
    await expect(service.delete("builtin-soft")).rejects.toThrow();
    await service.delete(user.id);
    expect((await service.list()).filter(p => !p.builtin)).toHaveLength(0);
  });
  it("損壞與不相容的預設不被載入", async () => {
    const root = await directory(),
      service = new PresetService(root);
    await service.save("test", defaultEffects());
    const [file] = await readdir(root);
    await writeFile(join(root, file!), JSON.stringify({ schemaVersion: 99 }));
    await expect(service.list()).rejects.toThrow("INVALID_PRESET");
  });
});
