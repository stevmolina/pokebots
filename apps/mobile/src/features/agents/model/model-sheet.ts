import { PICKER_PROVIDERS } from "@pokebots/contracts/agent-providers";
import { type AgentModelOption, type AgentProviderId, providerDisplayName } from "@pokebots/contracts/ipc";

/** The agent's model as the sheet marks it: its provider and its id. */
export interface ModelSheetSelection {
  provider: AgentProviderId;
  id: string | undefined;
}

/**
 * The provider chips of the model sheet: the agent's provider first, then the other providers that
 * list a model, in the picker's order, then any provider the picker does not name.
 */
export function modelSheetProviders(models: readonly AgentModelOption[], current: AgentProviderId): AgentProviderId[] {
  const listed = new Set(models.map((model) => model.provider));
  const order = [...PICKER_PROVIDERS, ...[...listed].filter((provider) => !PICKER_PROVIDERS.includes(provider))];
  return [current, ...order.filter((provider) => provider !== current && listed.has(provider))];
}

export interface ModelSheetRows {
  /** The agent's model when the list shows it: the first row, with the check. */
  selected: AgentModelOption | undefined;
  /** The other models of the main list, in the server's order. */
  main: AgentModelOption[];
  /** The models that fold under "Older models". Empty while searching: a search lists every match. */
  older: AgentModelOption[];
}

/**
 * The rows of the model sheet. Without a search: the models of the chosen provider, the agent's model
 * first, and the models that the server's picker folds (`listing: "older"`) under Older models, as
 * desktop does. The agent's model never folds. A search looks in every provider and folds nothing.
 */
export function modelSheetRows(
  models: readonly AgentModelOption[],
  { provider, selection, search }: { provider: AgentProviderId; selection: ModelSheetSelection; search: string },
): ModelSheetRows {
  const query = search.trim().toLowerCase();
  const isSelected = (model: AgentModelOption) => model.provider === selection.provider && model.id === selection.id;
  if (query) {
    const words = query.split(/\s+/);
    const matches = models.filter((model) => {
      const text = `${model.name} ${model.id} ${providerDisplayName(model.provider)}`.toLowerCase();
      return words.every((word) => text.includes(word));
    });
    return {
      selected: matches.find(isSelected),
      main: matches.filter((model) => !isSelected(model)),
      older: [],
    };
  }
  const listed = models.filter((model) => model.provider === provider);
  const selected = listed.find(isSelected);
  const rest = listed.filter((model) => model !== selected);
  const older = rest.filter((model) => model.listing === "older");
  const main = rest.filter((model) => model.listing !== "older");
  // A provider whose every model is older has nothing to fold them under, so they all show.
  if (!selected && main.length === 0) return { selected, main: older, older: [] };
  return { selected, main, older };
}

/** A model name without its provider word, as the chip names the provider: "Opus 5.5". As on desktop. */
export function shortModelName(model: Pick<AgentModelOption, "name" | "provider">): string {
  const prefix = `${providerDisplayName(model.provider)} `;
  return (model.name.startsWith(prefix) && model.name.slice(prefix.length)) || model.name;
}
