import { createApp } from "vue";
import App from "./app/App.vue";
import AppButton from "./components/ui/AppButton.vue";
import "./styles/tokens.css";
import "./styles/base.css";
import "./styles/workspace.css";

declare module "vue" {
  interface GlobalComponents {
    AppButton: typeof AppButton;
  }
}

createApp(App).component("AppButton", AppButton).mount("#app");
