/** 版本 1 Bloom 參數；半徑永遠採原圖像素，顏色採非預乘 sRGB 0–1。 */
export interface EffectParameters {
  readonly schemaVersion: 1;
  readonly threshold: number;
  /** 相對 threshold 的柔和區寬度比例，0 為硬門檻。 */
  readonly softKnee: number;
  readonly radiusPx: number;
  readonly intensity: number;
  /** 只乘在光效上的 EV，倍率為 2^EV。 */
  readonly exposureEv: number;
  readonly colorize: {
    readonly rgb: readonly [number, number, number];
    readonly amount: number;
  };
  /** 可選擴充區塊；舊預設未包含時按漫射、零霧化／色散解讀。 */
  readonly advanced?: AdvancedEffects;
}

/** 所有尺度均以原圖為準；旋轉向右 0°、順時針為正。 */
export interface AdvancedEffects {
  readonly mode: "diffuse" | "streak";
  readonly hazeAmount: number;
  readonly dispersionAmount: number;
  readonly rotationDeg: number;
  readonly streakDetail: number;
}
