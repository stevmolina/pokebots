/**
 * Made-up people for the temporary-list mockup. The design preview reads no server, so this text
 * stays literal, the same as `preview-data.ts`.
 */

export interface PreviewPerson {
  id: string;
  name: string;
  server: string;
  status: string;
  agent: string | null;
  online: boolean;
}

export const PREVIEW_PEOPLE: readonly PreviewPerson[] = [
  { id: "vic", name: "Vic", server: "Resorsi VPS", status: "Active now", agent: "Research", online: true },
  { id: "renzo", name: "Renzo", server: "Contabo", status: "Active now", agent: "Chief", online: true },
  { id: "fede", name: "Fede", server: "Personal VPS", status: "Active now", agent: null, online: true },
  {
    id: "ana",
    name: "Ana",
    server: "Personal VPS",
    status: "Last seen 2h ago",
    agent: "Sales Outbound",
    online: false,
  },
];

export const PREVIEW_PEOPLE_COPY = {
  you: "Steven",
  people: "People",
  hides: "Hides in 4 min",
  closeList: "Close people list",
  addPlaceholder: "Add person by email...",
  add: "Add",
  kept: "1 invite · hidden here",
  keptLabel: "People, 1 invite hidden here",
  hiddenLabel: "People, hidden",
  include: "Include in conversation",
  chief: "My Chief",
  research: "Vic's Research",
  join: "Join my conversation",
  joinAction: "Join",
  joinNote: "The people list hides after you join. Open it again from the bottom of Chats.",
  vicStatus: "Active now · vic@resorsi.com",
  vicServer: "Resorsi VPS",
  inviteKicker: "Hides in 4 min · Just now",
  inviteTitle: "Steven invites you to a conversation",
  inviteMeta: "Personal VPS · with Chief",
  inviteLabel: "Conversation invite",
  close: "Close",
} as const;

export function hiddenPeopleLine(online: number): string {
  return `Hidden · ${online} online`;
}
