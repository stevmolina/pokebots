import type { UpdateStatus } from "@pokebots/contracts/ipc";
import { sourceText } from "@pokebots/i18n/source";
import { AppUpdateScreen } from "@pokebots/ui/features/updates/AppUpdateScreen";
import { fn } from "storybook/test";
import type { Meta, StoryObj } from "storybook-solidjs-vite";

function status(overrides: Partial<UpdateStatus>): UpdateStatus {
  return {
    phase: "ready",
    currentVersion: "1.7.0",
    availableVersion: "1.7.1",
    progress: 100,
    checkedAt: "2026-12-07T07:30:00.000Z",
    message: null,
    errorCode: null,
    ...overrides,
  };
}

const meta = {
  title: "Updates/AppUpdateScreen",
  component: AppUpdateScreen,
  args: {
    status: status({}),
    onUpdate: fn(() => Promise.resolve()),
    onOpenDownloadPage: fn(),
    onDismiss: fn(),
  },
  parameters: { layout: "fullscreen", a11y: { test: "error" } },
} satisfies Meta<typeof AppUpdateScreen>;

export default meta;
type Story = StoryObj<typeof meta>;

export const Ready: Story = {};

export const Downloading: Story = {
  args: { status: status({ phase: "downloading", progress: 64 }) },
};

export const Installing: Story = {
  args: { status: status({ phase: "installing", progress: null }) },
};

export const WaitingForWork: Story = {
  args: {
    status: status({ phase: "installing", progress: null, message: sourceText("status.update.waitingForWork") }),
  },
};

export const ErrorState: Story = {
  args: {
    status: status({
      phase: "error",
      progress: null,
      errorCode: "install_failed",
      message: "Could not replace the installed app.",
    }),
  },
};
