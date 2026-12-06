import { ChangeDetectionStrategy, Component } from "@angular/core";
import { EditorComponent } from "./features/editor/editor.component";

/** 主編輯器入口，影像工作與桌面能力由功能元件及服務管理。 */
@Component({
  selector: "lumabloom-root",
  standalone: true,
  imports: [EditorComponent],
  templateUrl:"./app.component.html",
  styleUrl:"./app.component.scss",
  changeDetection: ChangeDetectionStrategy.OnPush,
})
export class AppComponent {}
