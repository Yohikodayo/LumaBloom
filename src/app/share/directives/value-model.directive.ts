import {
  Directive,
  ElementRef,
  EventEmitter,
  HostListener,
  Input,
  OnChanges,
  Output,
  inject,
} from "@angular/core";

/** 原生控制項的輕量值繫結，保持 number／boolean／string 型別，不額外引入表單套件。 */
@Directive({ selector: "[valueModel]", standalone: true })
export class ValueModelDirective<
  T extends string | number | boolean,
> implements OnChanges {
  @Input({ required: true }) valueModel!: T;
  @Output() valueModelChange = new EventEmitter<T>();
  private readonly element =
    inject<ElementRef<HTMLInputElement | HTMLSelectElement>>(ElementRef);
  ngOnChanges(): void {
    const element = this.element.nativeElement;
    if (element instanceof HTMLInputElement && element.type === "checkbox")
      element.checked = Boolean(this.valueModel);
    else element.value = String(this.valueModel);
  }
  @HostListener("input") input(): void {
    const element = this.element.nativeElement;
    const value =
      element instanceof HTMLInputElement && element.type === "checkbox"
        ? element.checked
        : typeof this.valueModel === "number"
          ? Number(element.value)
          : element.value;
    this.valueModelChange.emit(value as T);
  }
}
