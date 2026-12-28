import { createApp } from "vue";
import ModalClose from "./components/ui/ModalClose.vue";
import App from "./app/LoginShell.vue";
import AppButton from "./components/ui/AppButton.vue";
import "./styles/tokens.css";
import "./styles/base.css";
import "./styles/workspace.css";

declare module "vue" {
  interface GlobalComponents {
    ModalClose: typeof ModalClose;
    AppButton: typeof AppButton;
  }
}

createApp(App).component("ModalClose", ModalClose).component("AppButton", AppButton).mount("#app");
