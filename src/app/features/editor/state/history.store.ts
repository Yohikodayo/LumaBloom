/** 不可變快照歷史，以實際序列化 UTF-8 位元組估算並限制記憶體。 */
export class HistoryStore<T> {
  private past: { value: T; bytes: number }[] = [];
  private future: { value: T; bytes: number }[] = [];
  private total = 0;
  constructor(private readonly budgetBytes: number) {}
  get canUndo(): boolean {
    return this.past.length > 0;
  }
  get canRedo(): boolean {
    return this.future.length > 0;
  }
  /** 在套用新狀態之前檢查單份快照，避免復原時才超出預算。 */
  assertSize(value: T): void {
    if (
      new TextEncoder().encode(JSON.stringify(value)).byteLength >
      this.budgetBytes
    )
      throw new Error("目前編輯紀錄超過可用記憶體。");
  }
  /** 提交一次使用者操作前的狀態，並清除原先的重做分支。 */
  push(value: T): void {
    const bytes = new TextEncoder().encode(JSON.stringify(value)).byteLength;
    if (bytes > this.budgetBytes)
      throw new Error("目前編輯紀錄超過可用記憶體。");
    this.total -= this.future.reduce((sum, item) => sum + item.bytes, 0);
    this.future = [];
    this.past.push({ value: structuredClone(value), bytes });
    this.total += bytes;
    while (this.total > this.budgetBytes && this.past.length > 1)
      this.total -= this.past.shift()!.bytes;
  }
  /** 取回前一狀態並以獨立副本保存目前狀態供重做。 */
  undo(current: T): T | undefined {
    return this.move(this.past, this.future, current);
  }
  /** 取回重做狀態，不與呼叫端共享可變參照。 */
  redo(current: T): T | undefined {
    return this.move(this.future, this.past, current);
  }
  clear(): void {
    this.past = [];
    this.future = [];
    this.total = 0;
  }
  private move(
    from: { value: T; bytes: number }[],
    to: { value: T; bytes: number }[],
    current: T,
  ): T | undefined {
    this.assertSize(current);
    const entry = from.pop();
    if (!entry) return undefined;
    this.total -= entry.bytes;
    const bytes = new TextEncoder().encode(JSON.stringify(current)).byteLength;
    to.push({ value: structuredClone(current), bytes });
    this.total += bytes;
    while (this.total > this.budgetBytes && to.length > 1)
      this.total -= to.shift()!.bytes;
    return entry.value;
  }
}
