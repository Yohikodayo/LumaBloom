import {
  mkdir,
  readFile,
  readdir,
  rename,
  stat,
  unlink,
  writeFile,
} from "node:fs/promises";
import { join } from "node:path";
import { randomUUID } from "node:crypto";
import type { Preset } from "../../shared/contracts/editor";
import type { EffectParameters } from "../../shared/contracts/effects";
import { defaultEffects, defaultAdvanced } from "../../shared/defaults/effects";
import { isId, isName, isPreset } from "../../shared/validation/editor";
import { snapshotEffects } from "../../shared/validation/effects";

/** 版本化預設只保存效果，不保存來源、遮色片或個人路徑。 */
export class PresetService {
  constructor(private readonly directory: string) {}
  async list(): Promise<Preset[]> {
    await mkdir(this.directory, { recursive: true });
    const result: Preset[] = [
      {
        id: "builtin-soft",
        name: "柔和光暈",
        builtin: true,
        schemaVersion: 1,
        parameters: defaultEffects(),
      },
      {
        id: "builtin-portrait", name: "漫射柔光人像", builtin: true, schemaVersion: 1,
        parameters: { ...defaultEffects(), threshold: 0.25, softKnee: 0.7, radiusPx: 690, intensity: 0.28, advanced: { ...defaultAdvanced(), hazeAmount: 0.15 } },
      },
      {
        id: "builtin-streak", name: "光源條紋", builtin: true, schemaVersion: 1,
        parameters: { ...defaultEffects(), radiusPx: 384, advanced: { ...defaultAdvanced(), mode: "streak", streakDetail: 0.9, dispersionAmount: 0.15 } },
      },
    ];
    const files = (await readdir(this.directory)).filter(
      (name) => name.endsWith(".json") && isId(name.slice(0, -5)),
    );
    if (files.length > 1000) throw new Error("PRESET_LIMIT");
    for (const file of files) {
      if ((await stat(join(this.directory, file))).size > 65536)
        throw new Error("INVALID_PRESET");
      const value: unknown = JSON.parse(
        await readFile(join(this.directory, file), "utf8"),
      );
      if (!isPreset(value) || value.builtin || value.id !== file.slice(0, -5))
        throw new Error("INVALID_PRESET");
      result.push(value);
    }
    return result;
  }
  async save(name: string, parameters: EffectParameters): Promise<void> {
    if (!isName(name)) throw new Error("INVALID_PRESET");
    const preset: Preset = {
      id: randomUUID(),
      name: name.trim(),
      builtin: false,
      schemaVersion: 1,
      parameters: snapshotEffects(parameters),
    };
    await mkdir(this.directory, { recursive: true });
    const target = join(this.directory, preset.id + ".json"),
      temporary = target + ".tmp";
    try {
      await writeFile(temporary, JSON.stringify(preset), {
        flag: "wx",
        mode: 0o600,
      });
      await rename(temporary, target);
    } finally {
      await unlink(temporary).catch(() => {});
    }
  }
  async delete(id: string): Promise<void> {
    if (!isId(id)) throw new Error("INVALID_PRESET");
    await unlink(join(this.directory, id + ".json"));
  }
}
