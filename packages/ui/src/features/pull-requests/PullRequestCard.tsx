import type { PullRequest } from "@pokebots/team-client/pull-request-types";
import { Button } from "../../button";
import type { AgentProfile } from "../../data";
import { PullRequestFace, PullRequestStatus } from "./PullRequestParts";

/** A pull request that a message links, as a live card under the message. A click opens it beside the chat. */
export function PullRequestCard(props: {
  pull: PullRequest;
  agent: AgentProfile | undefined;
  open: boolean;
  onOpen: () => void;
}) {
  return (
    <Button
      type="button"
      variant="ghost"
      class="pull-card"
      data-open={props.open ? "" : undefined}
      onClick={() => props.onOpen()}
    >
      <PullRequestFace pull={props.pull} agent={props.agent} />
      <span class="pull-card-text">
        <span class="pull-card-title">{props.pull.title}</span>
        <PullRequestStatus pull={props.pull} />
      </span>
    </Button>
  );
}
