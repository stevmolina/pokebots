// The chat E2E must use the same React and React Query modules as the phone's hooks.
import { QueryClient, QueryClientProvider, QueryObserver, type QueryObserverOptions } from "@tanstack/react-query";
import { createElement } from "react";
import { renderToString } from "react-dom/server";

export function createChatQueryClient() {
  const client = new QueryClient();
  return {
    client,
    visit(screen: () => null) {
      renderToString(createElement(QueryClientProvider, { client }, createElement(screen)));
    },
    observe<T>(options: QueryObserverOptions<T>) {
      return new QueryObserver(client, options);
    },
  };
}
