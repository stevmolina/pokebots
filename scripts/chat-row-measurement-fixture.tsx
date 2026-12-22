import { render } from "@solidjs/web";
import { createSignal, For, Show } from "solid-js";
import { createChatVirtualizer } from "../packages/ui/src/features/conversation/createChatVirtualizer";

const initialMessageCount = 25;
const messages = Array.from({ length: initialMessageCount + 1 }, (_, index) => `Message ${index + 1}`);
const chat = document.createElement("section");
const [sent, setSent] = createSignal(false);
const [tableRows, setTableRows] = createSignal(10);
const [selected, setSelected] = createSignal<number>();

function Chat() {
  let scrollElement: HTMLDivElement | undefined;
  const count = () => initialMessageCount + Number(sent());
  const rows = createChatVirtualizer<HTMLDivElement, HTMLDivElement>({
    count,
    getScrollElement: () => scrollElement ?? null,
    estimateSize: () => 128,
    getItemKey: (index) => messages[index] ?? index,
    keyVersion: count,
    scrollMargin: () => 0,
    stickToLatest: () => true,
    followLatest: (element) => {
      element.scrollTop = element.scrollHeight;
    },
  });

  return (
    <div
      ref={scrollElement}
      style={{ height: "940px", overflow: "auto", "overflow-anchor": "none" }}
      role="log"
      aria-label="Chat"
    >
      <div style={{ position: "relative", height: rows.isVirtualized() ? `${rows.getTotalSize()}px` : "auto" }}>
        <For each={rows.getVirtualItems()}>
          {(row) => (
            <article
              data-index={row.index}
              ref={rows.measureElement}
              style={{
                position: rows.isVirtualized() ? "absolute" : "relative",
                top: "0",
                width: "100%",
                "min-height":
                  row.index === initialMessageCount
                    ? "210px"
                    : row.index < initialMessageCount - 1
                      ? "76px"
                      : undefined,
                transform: rows.isVirtualized() ? `translateY(${row.start}px)` : "none",
              }}
            >
              <Show when={row.index === initialMessageCount - 1} fallback={<p>{row.key}</p>}>
                <table aria-label="Long reply">
                  <tbody>
                    <For each={Array.from({ length: tableRows() }, (_, index) => index + 1)}>
                      {(index) => (
                        <tr>
                          <td style={{ height: "74px" }}>
                            <button type="button" onClick={() => setSelected(index)}>
                              Select result {index}
                            </button>
                          </td>
                        </tr>
                      )}
                    </For>
                  </tbody>
                </table>
              </Show>
            </article>
          )}
        </For>
      </div>
    </div>
  );
}

render(() => <Chat />, chat);
render(
  () => (
    <>
      <button
        type="button"
        onClick={() => {
          document.body.append(chat);
          const scroll = chat.firstElementChild;
          if (scroll) scroll.scrollTop = scroll.scrollHeight;
        }}
      >
        Open chat
      </button>
      <button type="button" onClick={() => setSent(true)}>
        Send a message
      </button>
      <button type="button" onClick={() => setTableRows(12)}>
        Expand reply
      </button>
      <output>{selected() ? `Selected result ${selected()}` : ""}</output>
    </>
  ),
  document.body,
);
