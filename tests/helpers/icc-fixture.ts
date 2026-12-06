/** 自行建立 RGB matrix/TRC ICC v4 fixture，不使用或散布作業系統描述檔。 */
export function iccProfileFixture(gamma = 1): Uint8Array<ArrayBuffer> {
  const bytes = new Uint8Array(312);
  const view = new DataView(bytes.buffer);
  const text = (offset: number, value: string): void => {
    [...value].forEach((letter, i) => { bytes[offset + i] = letter.charCodeAt(0); });
  };
  const fixed = (offset: number, value: number): void => { view.setInt32(offset, Math.round(value * 65536)); };
  view.setUint32(0, bytes.length); bytes[8] = 4; bytes[9] = 0x30;
  text(12, "mntr"); text(16, "RGB "); text(20, "XYZ "); text(36, "acsp");
  [0.9642, 1, 0.8249].forEach((value, i) => fixed(68 + i * 4, value));
  view.setUint32(128, 7);
  const names = ["rXYZ", "gXYZ", "bXYZ", "wtpt", "rTRC", "gTRC", "bTRC"];
  const xyz = [[0.4360747, 0.2225045, 0.0139322], [0.3850649, 0.7168786, 0.0971045], [0.1430804, 0.0606169, 0.7141733], [0.9642, 1, 0.8249]];
  names.forEach((name, i) => {
    const position = 132 + i * 12, offset = i < 4 ? 216 + i * 20 : 296;
    text(position, name); view.setUint32(position + 4, offset); view.setUint32(position + 8, i < 4 ? 20 : 16);
    if (i < 4) {
      text(offset, "XYZ "); xyz[i]!.forEach((value, channel) => fixed(offset + 8 + channel * 4, value));
    }
  });
  text(296, "para"); fixed(308, gamma);
  return bytes;
}
