import { bootstrapApplication } from "@angular/platform-browser";
import { AppComponent } from "./app/app.component";
import { appConfig } from "./app/app.config";

void bootstrapApplication(AppComponent, appConfig).catch(() => {
  document.body.textContent = "APP_START_FAILED：無法載入 LumaBloom 介面。";
});
