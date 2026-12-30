import { bindAccountZone } from "./shared/ui-constitution/dateFormat";
import { useSessionStore } from "./stores/session";
import { createApp } from "vue";
import ModalClose from "./components/ui/ModalClose.vue";
import DialogFooter from "./components/ui/DialogFooter.vue";
import PaginationBar from "./components/ui/PaginationBar.vue";
import ControlIcon from "./components/ui/ControlIcon.vue";
import App from "./app/LoginShell.vue";
import AppButton from "./components/ui/AppButton.vue";
import "./styles/tokens.css";
import "./styles/base.css";
import "./styles/workspace.css";

declare module "vue" {
  interface GlobalComponents {
    DialogFooter: typeof DialogFooter;
    PaginationBar: typeof PaginationBar;
    ControlIcon: typeof ControlIcon;
    ModalClose: typeof ModalClose;
    AppButton: typeof AppButton;
  }
}

const { accountTimeZone } = useSessionStore();
bindAccountZone(() => accountTimeZone.value);

createApp(App)
  .component("DialogFooter", DialogFooter)
  .component("PaginationBar", PaginationBar)
  .component("ControlIcon", ControlIcon)
  .component("ModalClose", ModalClose)
  .component("AppButton", AppButton)
  .mount("#app");
