import { defineAsyncComponent, h, type AsyncComponentLoader, type Component } from "vue";

const loadingComponent = {
  inheritAttrs: false,
  render: () => h("p", { role: "status" }, "页面加载中…")
};
const errorComponent = {
  inheritAttrs: false,
  render: () => h("p", { role: "alert" }, [
    "页面加载失败，请检查网络后重试。",
    h("button", { type: "button", onClick: () => window.location.reload() }, "刷新重试")
  ])
};

export function asyncPage<T extends Component>(loader: AsyncComponentLoader<T>) {
  return defineAsyncComponent<T>({
    loader, loadingComponent, errorComponent, timeout: 20_000,
    onError(_error, retry, fail, attempts) {
      if (attempts === 1) retry();
      else fail();
    }
  });
}
