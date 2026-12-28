import { SheetPageStack } from "@/shared/components/sheet-page-stack";

export const unstable_settings = { anchor: "index" };

/** The page sets its title: one sheet edits the text, the reviewers or the labels. */
export default function PullRequestEditLayout() {
  return <SheetPageStack />;
}
