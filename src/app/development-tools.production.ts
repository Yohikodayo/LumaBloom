/** 正式應用不載入合成數值測試 runner。 */
export const developmentTools = {
  enabled: false,
  async createSynthetic():Promise<Uint8Array<ArrayBuffer>>{throw new Error('正式版本不提供測試來源。');},
  async validate(large = false): Promise<object> {
    void large;
    throw new Error("正式版本不提供開發驗證工具。");
  },
};
