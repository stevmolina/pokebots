import { ComposerEditor } from "@pokebots/ui/features/conversation/ComposerEditor";
import { render, screen } from "@solidjs/testing-library";
import { expect, it, vi } from "vitest";

it.each([
  { partial: "", label: "Transcribing…" },
  { partial: "spoken words", label: "Finishing…" },
])("shows $label during final dictation without writing the preview into the draft", async ({ partial, label }) => {
  const onValueChange = vi.fn();
  render(() => (
    <ComposerEditor
      agentId="agent"
      agents={[]}
      value="Typed draft"
      placeholder="Message"
      ariaLabel="Message"
      disabled
      dictation={{ text: partial, final: true }}
      onValueChange={onValueChange}
      onSubmit={vi.fn()}
    />
  ));
  expect(await screen.findByRole("status")).toHaveTextContent(label);
  for (const word of partial.split(" ").filter(Boolean)) expect(screen.getByText(word)).toBeVisible();
  expect(screen.getByRole("textbox", { name: "Message" })).toHaveTextContent("Typed draft");
  expect(onValueChange).not.toHaveBeenCalled();
});
