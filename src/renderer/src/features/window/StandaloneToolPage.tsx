import { IconButton, X } from "@pokebots/ui";
import { useText } from "@pokebots/ui/text";
import { onSettled, type ParentProps, Show } from "solid-js";

export function StandaloneToolPage(props: ParentProps<{ onClose?: (() => void) | undefined }>) {
  const { t } = useText();
  let page: HTMLElement | undefined;
  onSettled(() => {
    page?.focus({ preventScroll: true });
    const closeOnEscape = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented || event.isComposing || !props.onClose) return;
      const target = event.target instanceof Element ? event.target : null;
      if (target?.closest("[role=dialog], [role=alertdialog], [role=menu], [role=listbox]")) return;
      if (target !== document.body && !page?.contains(target)) return;
      event.preventDefault();
      props.onClose();
    };
    document.addEventListener("keydown", closeOnEscape);
    return () => document.removeEventListener("keydown", closeOnEscape);
  });
  return (
    <main class="standalone-tool-page" tabindex={-1} ref={(element) => (page = element)}>
      <Show when={props.onClose}>
        {(close) => (
          <IconButton
            class="standalone-tool-close"
            variant="secondary"
            size="icon"
            label={t("common.close")}
            onClick={close()}
          >
            <X aria-hidden="true" />
          </IconButton>
        )}
      </Show>
      <div class="standalone-tool-content">
        <div class="standalone-tool-column">{props.children}</div>
      </div>
    </main>
  );
}
