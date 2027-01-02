// The /download pages: one per operating system and phone app, and a hub that lists them. Each
// statement here comes from the release configuration, README.md or docs/TROUBLESHOOTING.md, and for
// the phone apps from the native module minimums, the Mobile Connect settings and the mobile changelog. Keep it to what the
// released app does, because these pages are what a search engine shows for "OpenBot for Linux".

import { ANDROID_APK_AVAILABLE } from "./android-apk";
import { DOWNLOAD_PLATFORM_ORDER, type DownloadPlatform } from "./download-platforms";
import { faqStructuredData, type LandingQuestion } from "./landing-faq";
import { POKEBOTS_ANDROID_APK_LINK, POKEBOTS_DOWNLOAD_LINKS, POKEBOTS_DOWNLOAD_PAGE_LINKS } from "./landing-links";
import { MOBILE_APP_ORDER, MOBILE_APPS, type MobilePlatform } from "./mobile-apps";
import { OPENBOT_X_HANDLE, type PageSocialImage, POKEBOTS_SITE_URL, pageSocialImageMeta } from "./site-metadata";
import { POKEBOTS_SOFTWARE_APPLICATION } from "./software-application";

/** The sitemap date of the pages. Change it when their text changes. */
export const DOWNLOAD_PAGES_UPDATED_AT = "2027-01-01";

/** A system with its own page: a desktop installer or a phone app. */
export type DownloadPagePlatform = DownloadPlatform | MobilePlatform;

/** The desktop systems first, then the phone apps, as the hub and the landing page list them. */
export const DOWNLOAD_PAGE_ORDER: readonly DownloadPagePlatform[] = [...DOWNLOAD_PLATFORM_ORDER, ...MOBILE_APP_ORDER];

export interface DownloadInstaller {
  /** The button text where the system is not on screen, such as a list of every installer. */
  label: string;
  /** The button text inside a card or panel that already names the system. */
  shortLabel: string;
  /** Which computer the file is for, for a reader who has to choose between two. */
  detail: string;
  href: string;
  /** A store page on another site, which opens in a new tab. */
  external?: boolean;
}

/** One line of the spec sheet: what the computer needs, or what the download is. */
interface DownloadSpec {
  label: string;
  value: string;
}

/** One instruction. `code` is a command to copy, shown under the text. */
export interface DownloadStep {
  text: string;
  code?: string;
  /** A page or file that the step sends the reader to, shown under the text. */
  link?: { label: string; href: string };
}

interface DownloadPageSection {
  title: string;
  steps: readonly DownloadStep[];
}

export interface DownloadPageContent {
  platform: DownloadPagePlatform;
  /** The name a reader uses for the system, which the headings and the breadcrumb show. */
  name: string;
  title: string;
  description: string;
  heading: string;
  intro: string;
  installers: readonly DownloadInstaller[];
  specs: readonly DownloadSpec[];
  installSteps: readonly DownloadStep[];
  /** Optional steps for one situation, such as a distribution that needs a security profile. */
  extraSections: readonly DownloadPageSection[];
  notes: readonly string[];
  faq: readonly LandingQuestion[];
  /** schema.org `operatingSystem` for this page's installer. */
  operatingSystem: string;
}

/** The English answer of the home page question "Which AI models can Pokebots use?". */
const PROVIDERS_ANSWER =
  "Codex, Claude Code, Gemini, Grok, OpenCode, Cursor, Cline, Muse Code and Pi, and Inception's Mercury models. You can also run any agent that speaks the Agent Client Protocol, such as Goose or Qwen Code, connect any OpenAI-compatible endpoint, and use local models in Ollama or LM Studio.";
const FREE_ANSWER =
  "Yes, for personal and other noncommercial use. The app costs $0, with no locked features. You pay only your AI provider, through the plan or API key you already have. Commercial use needs a license.";
const CONNECT_STEP: DownloadStep = {
  text: "Connect a provider, such as Codex with your ChatGPT plan or Claude Code with your Claude plan. Then describe the agent you want in one prompt and save it.",
};
const UPDATES_NOTE = "Pokebots checks for new versions and updates itself.";
const NETWORK_NOTE = "The AI provider you choose needs an internet connection. A local model needs none.";
const UPDATES_SPEC: DownloadSpec = { label: "Updates", value: "Automatic" };
// Windows and Linux are the Pokebots Desktop beta, which has no update feed.
const MANUAL_UPDATES_SPEC: DownloadSpec = { label: "Updates", value: "Manual" };

/** The SHA-256 list of the release that the installer button of the system downloads. */
function checksumsLink(platform: "windows" | "linux") {
  return { label: "Open SHA256SUMS.txt", href: `${POKEBOTS_DOWNLOAD_LINKS[platform]}?file=checksums` };
}

const COMPUTER_STEP: DownloadStep = {
  text: "Install Pokebots on the Mac, Windows or Linux computer that runs your agents, and sign in to your Pokebots account.",
};
const GENERATE_CODE_STEP: DownloadStep = {
  text: "On the computer, open Settings, then Mobile Connect, and select Generate QR code. The code expires after two minutes and works for one sign-in.",
};
const PHONE_NOTES = [
  "Your chats and files stay on the computer that runs your agents. The phone connects to it over an encrypted connection, directly between your devices when it can, and no cloud stores your chats or files.",
  "You set up no VPN or tunnel. Remote access needs a Pokebots account.",
  "The computer must be on and running Pokebots for the phone to reach your agents.",
  "To remove a phone, open Settings, then Mobile Connect, on the computer and disconnect it. Its access stops at once.",
];
const PHONE_COMPUTER_QUESTION: LandingQuestion = {
  question: "Do I need a computer to use the mobile app?",
  answer:
    "Yes. The app controls the agents that run in Pokebots on your Mac, Windows or Linux computer, or on a server that runs Pokebots. Your chats and files stay there.",
};
const PHONE_FREE_ANSWER =
  "Yes. The app costs $0. You pay only your AI provider, through the plan or API key you already have.";

/**
 * What the Android page adds while a version has an APK (./android-apk.ts). The APK is for a phone
 * with no Google Play, so Google Play stays the first download.
 */
const ANDROID_APK = {
  installer: {
    label: "Download the APK",
    shortLabel: "APK",
    detail: "For a phone with no Google Play",
    href: POKEBOTS_ANDROID_APK_LINK,
  },
  section: {
    title: "Install from the APK",
    steps: [
      {
        text: "Use the APK when your phone has no Google Play. On the phone, open this page in the browser and select Download the APK.",
      },
      {
        text: "Open the downloaded file. Android asks you to let the browser install apps: allow it, then select Install.",
      },
      { text: "Open Pokebots and connect it to your computer with the QR code, as the steps above show." },
    ],
  },
  notes: [
    "The APK is for a phone with a 64-bit ARM processor.",
    "With the APK, the app tells you when a new version is ready. Download the APK from this page again and install it over the app. You keep your sign-in.",
    "The APK build gets no push notifications.",
  ],
  question: {
    question: "Can I install Pokebots for Android without Google Play?",
    answer: "Yes. Download the APK from this page and open it on your phone. It is free.",
  },
} satisfies {
  installer: DownloadInstaller;
  section: DownloadPageSection;
  notes: readonly string[];
  question: LandingQuestion;
};

function providersQuestion(system: string): LandingQuestion {
  return {
    question: `Which AI agents can I run on ${system}?`,
    answer: PROVIDERS_ANSWER,
  };
}

export const DOWNLOAD_PAGES: Record<DownloadPagePlatform, DownloadPageContent> = {
  macos: {
    platform: "macos",
    name: "macOS",
    title: "Download Pokebots for Mac: AI agent app for macOS",
    description:
      "Download Pokebots for macOS 13 or later on Apple silicon. A free app that runs Codex, Claude Code, Gemini and Grok agents as a team on your Mac.",
    heading: "Pokebots for Mac",
    intro:
      "Run a team of AI agents on your Mac with the ChatGPT, Claude, Gemini or Grok plan you already pay for, or with your own model. Your chats and files stay on your Mac.",
    installers: [
      {
        label: "Download for Apple silicon",
        shortLabel: "Apple silicon",
        detail: "For a Mac with M1 or newer",
        href: POKEBOTS_DOWNLOAD_LINKS.macos,
      },
    ],
    specs: [
      { label: "System", value: "macOS 13 Ventura or later" },
      { label: "Processor", value: "Apple silicon" },
      { label: "File", value: "DMG, notarized by Apple" },
      UPDATES_SPEC,
    ],
    installSteps: [
      {
        text: "Download the DMG. Your Mac needs Apple silicon: open the Apple menu, choose About This Mac and look for a “Chip” line. A Mac with a “Processor” line has an Intel processor, and there is no build for it.",
      },
      { text: "Open the DMG and drag Pokebots to the Applications folder." },
      {
        text: "Open Pokebots from Applications. The app is signed by its developer and notarized by Apple, so macOS only asks you once to confirm that you want to open an app from the internet.",
      },
      CONNECT_STEP,
    ],
    extraSections: [],
    notes: [
      UPDATES_NOTE,
      NETWORK_NOTE,
      "Computer Use needs the Screen Recording and Accessibility permissions. macOS asks for them, and Pokebots does not go around the prompts.",
    ],
    faq: [
      { question: "Is Pokebots free on Mac?", answer: FREE_ANSWER },
      {
        question: "Does Pokebots run on an Intel Mac?",
        answer: "No. Pokebots for Mac needs Apple silicon (M1 or newer). There is no build for Intel Macs.",
      },
      providersQuestion("a Mac"),
    ],
    operatingSystem: "macOS 13 or later (Apple silicon)",
  },
  windows: {
    platform: "windows",
    name: "Windows",
    title: "Download Pokebots for Windows: AI agent app for Windows 10 and 11",
    description:
      "Download Pokebots Desktop for Windows 10 or 11 on x64. A free beta app that runs Codex, Claude Code, Gemini and Grok agents as a team on your PC.",
    heading: "Pokebots for Windows",
    intro:
      "Run a team of AI agents on your PC with the ChatGPT, Claude, Gemini or Grok plan you already pay for, or with your own model. Your chats and files stay on your PC. The Windows app is a beta with the name Pokebots Desktop.",
    installers: [
      {
        label: "Download for Windows",
        shortLabel: "Windows x64",
        detail: "For a PC with a 64-bit Intel or AMD processor",
        href: POKEBOTS_DOWNLOAD_LINKS.windows,
      },
    ],
    specs: [
      { label: "System", value: "Windows 10 or 11" },
      { label: "Processor", value: "x64, Intel or AMD" },
      { label: "File", value: "Installer (.exe), not code-signed" },
      MANUAL_UPDATES_SPEC,
    ],
    installSteps: [
      { text: "Download the installer." },
      {
        text: "Check the file before you run it. In PowerShell, in the folder of the download, run this command and compare the result with the line for the .exe file in SHA256SUMS.txt.",
        code: "Get-FileHash .\\Pokebots-*-win-x64.exe",
        link: checksumsLink("windows"),
      },
      {
        text: "Run the installer. It is not code-signed, so Windows can show “Windows protected your PC”. If the checksum is the same, select More info, then Run anyway.",
      },
      { text: "The installer installs Pokebots Desktop for your user. Open it from the Start menu." },
      CONNECT_STEP,
    ],
    extraSections: [],
    notes: [
      "Pokebots Desktop for Windows does not update itself. To update it, download the new installer from this page and run it.",
      NETWORK_NOTE,
      "There is no build for Windows on Arm yet.",
    ],
    faq: [
      { question: "Is Pokebots free on Windows?", answer: FREE_ANSWER },
      {
        question: "Why does Windows warn about the installer?",
        answer:
          "The installer is not code-signed, so SmartScreen does not know its publisher. Download it only from this page, and compare its SHA-256 checksum with SHA256SUMS.txt from the same release. If the two are the same, select More info, then Run anyway.",
      },
      providersQuestion("Windows"),
    ],
    operatingSystem: "Windows 10 or later (x64)",
  },
  linux: {
    platform: "linux",
    name: "Linux",
    title: "Download Pokebots for Linux: AI agent app for Debian and Ubuntu",
    description:
      "Download Pokebots Desktop for Debian or Ubuntu on x64 as a .deb package. A free beta app that runs Codex, Claude Code, Gemini and Grok agents as a team on your computer.",
    heading: "Pokebots for Linux",
    intro:
      "Run a team of AI agents on your Linux computer with the ChatGPT, Claude, Gemini or Grok plan you already pay for, or with your own model. Your chats and files stay on your computer. The Linux app is a beta with the name Pokebots Desktop.",
    installers: [
      {
        label: "Download for Linux x64",
        shortLabel: "x64 .deb",
        detail: "For Debian or Ubuntu, when uname -m shows x86_64",
        href: POKEBOTS_DOWNLOAD_LINKS.linux,
      },
    ],
    specs: [
      { label: "System", value: "Debian or Ubuntu" },
      { label: "Processor", value: "x64" },
      { label: "File", value: ".deb package" },
      MANUAL_UPDATES_SPEC,
    ],
    installSteps: [
      {
        text: "Download the .deb file. Your computer must show x86_64 for this command. There is no arm64 build.",
        code: "uname -m",
      },
      {
        text: "Check the file. In the folder of the download, run this command and compare the result with the line for the .deb file in SHA256SUMS.txt.",
        code: "sha256sum Pokebots-*-linux-x64.deb",
        link: checksumsLink("linux"),
      },
      { text: "Install the package from the same folder.", code: "sudo apt install ./Pokebots-*-linux-x64.deb" },
      { text: "Open Pokebots Desktop from your app menu, or run this command.", code: "pokebots-desktop" },
      CONNECT_STEP,
    ],
    extraSections: [
      {
        title: "A server with no screen",
        steps: [
          {
            text: "The .deb package is a desktop app. To run Pokebots on a server with no screen, obey our VPS guide.",
            link: { label: "Install Pokebots on a VPS", href: "/guides/install-pokebots-vps" },
          },
        ],
      },
    ],
    notes: [
      "Each release is installed and started on Ubuntu 24.04 on x64 before it is published.",
      "The package sets up the AppArmor profile that the app sandbox needs.",
      "Pokebots Desktop for Linux does not update itself. To update it, download the new .deb file from this page and install it in the same way.",
      NETWORK_NOTE,
      "Remote desktop works in an X11 session, such as Xorg or Xvfb. It does not work under Wayland.",
    ],
    faq: [
      {
        question: "Is there an AI agent app for Linux?",
        answer:
          "Yes. Pokebots Desktop runs on Debian and Ubuntu on x64. It runs Codex, Claude Code, Gemini, Grok and OpenCode agents as a team, with the plans you already pay for or a local model.",
      },
      {
        question: "Which Linux distributions can install it?",
        answer: "Debian and Ubuntu on x64, with the .deb package. There is no AppImage and no RPM package.",
      },
      {
        question: "Does Pokebots run on arm64 Linux?",
        answer: "No. There is no arm64 build for Linux.",
      },
    ],
    operatingSystem: "Debian or Ubuntu Linux (x64)",
  },
  ios: {
    platform: "ios",
    name: "iPhone",
    title: "Download Pokebots for iPhone: your AI agents on your phone",
    description:
      "Get Pokebots for iPhone on the App Store. Chat with the AI agents on your computer, follow their work and send files from anywhere.",
    heading: "Pokebots for iPhone",
    intro:
      "Chat with the agents on your computer from anywhere, follow their progress and send them files. Get the app on the App Store.",
    installers: [
      {
        label: "Download on the App Store",
        shortLabel: "App Store",
        detail: "For an iPhone with iOS 16.4 or later",
        href: MOBILE_APPS.ios.href,
        external: true,
      },
    ],
    specs: [
      { label: "System", value: "iOS 16.4 or later" },
      { label: "Store", value: "App Store" },
      { label: "Needs", value: "Pokebots on a computer" },
      { label: "Updates", value: "Through the App Store" },
    ],
    installSteps: [
      COMPUTER_STEP,
      { text: "On your iPhone, install Pokebots from the App Store." },
      GENERATE_CODE_STEP,
      { text: "Open Pokebots on your iPhone, choose Scan QR code and point the camera at the code." },
    ],
    extraSections: [],
    notes: PHONE_NOTES,
    faq: [{ question: "Is Pokebots for iPhone free?", answer: PHONE_FREE_ANSWER }, PHONE_COMPUTER_QUESTION],
    operatingSystem: "iOS 16.4 or later",
  },
  android: {
    platform: "android",
    name: "Android",
    title: "Download Pokebots for Android: your AI agents on your phone",
    description: ANDROID_APK_AVAILABLE
      ? "Get Pokebots for Android on Google Play or as an APK. Chat with the AI agents on your computer, follow their work and send files from anywhere."
      : "Get Pokebots for Android on Google Play. Chat with the AI agents on your computer, follow their work and send files from anywhere.",
    heading: "Pokebots for Android",
    intro: ANDROID_APK_AVAILABLE
      ? "Chat with the agents on your computer from anywhere, follow their progress and send them files. Get the app on Google Play, or download the APK."
      : "Chat with the agents on your computer from anywhere, follow their progress and send them files. Get the app on Google Play.",
    installers: [
      {
        label: "Get it on Google Play",
        shortLabel: "Google Play",
        detail: "For a phone with Android 7.0 or later",
        href: MOBILE_APPS.android.href,
        external: true,
      },
      ...(ANDROID_APK_AVAILABLE ? [ANDROID_APK.installer] : []),
    ],
    specs: [
      { label: "System", value: "Android 7.0 or later" },
      { label: "Store", value: ANDROID_APK_AVAILABLE ? "Google Play, or an APK" : "Google Play" },
      { label: "Needs", value: "Pokebots on a computer" },
      { label: "Updates", value: ANDROID_APK_AVAILABLE ? "Google Play, or a new APK" : "Through Google Play" },
    ],
    installSteps: [
      COMPUTER_STEP,
      { text: "On your phone, install Pokebots from Google Play." },
      GENERATE_CODE_STEP,
      { text: "Open Pokebots on your phone, choose Scan QR code and point the camera at the code." },
    ],
    extraSections: ANDROID_APK_AVAILABLE ? [ANDROID_APK.section] : [],
    notes: [
      ...PHONE_NOTES,
      "The app does not ask for access to all your photos and videos. You choose photos and files with the system picker.",
      ...(ANDROID_APK_AVAILABLE ? ANDROID_APK.notes : []),
    ],
    faq: [
      { question: "Is Pokebots for Android free?", answer: PHONE_FREE_ANSWER },
      PHONE_COMPUTER_QUESTION,
      ...(ANDROID_APK_AVAILABLE ? [ANDROID_APK.question] : []),
    ],
    operatingSystem: "Android 7.0 or later",
  },
};

export const DOWNLOAD_HUB = {
  title: "Download Pokebots for Mac, Windows and Linux",
  description:
    "Download Pokebots, the free app that runs AI agents as a team on your computer. For macOS 13 or later on Apple silicon, Windows 10 or later on x64, and Debian or Ubuntu on x64.",
  heading: "Download Pokebots",
  intro:
    "Free for Mac, Windows and Linux, with apps for iPhone and Android. Get the installer for this computer, or choose a system below for its requirements and install steps.",
} as const;

/** One social card for the hub and the page of each system. */
const DOWNLOAD_SOCIAL_IMAGE: PageSocialImage = {
  path: "/social/download.jpg",
  alt: "Teamwork. Now installing. Pokebots agents around a glass ring",
};

export function downloadPagePath(platform: DownloadPagePlatform | "hub"): string {
  return POKEBOTS_DOWNLOAD_PAGE_LINKS[platform];
}

export function downloadPageUrl(platform: DownloadPagePlatform | "hub", siteUrl: string = POKEBOTS_SITE_URL): string {
  return new URL(downloadPagePath(platform), siteUrl).toString();
}

function breadcrumbData(platform: DownloadPagePlatform | "hub", siteUrl: string) {
  const trail = [
    { name: "Pokebots", url: siteUrl },
    { name: "Download", url: downloadPageUrl("hub", siteUrl) },
    ...(platform === "hub" ? [] : [{ name: DOWNLOAD_PAGES[platform].name, url: downloadPageUrl(platform, siteUrl) }]),
  ];
  return {
    "@context": "https://schema.org",
    "@type": "BreadcrumbList",
    itemListElement: trail.map((item, index) => ({
      "@type": "ListItem",
      position: index + 1,
      name: item.name,
      item: item.url,
    })),
  };
}

export function downloadPageHead(platform: DownloadPagePlatform | "hub", siteUrl: string) {
  const page = platform === "hub" ? undefined : DOWNLOAD_PAGES[platform];
  const title = page?.title ?? DOWNLOAD_HUB.title;
  const description = page?.description ?? DOWNLOAD_HUB.description;
  const url = downloadPageUrl(platform, siteUrl);
  const application = page
    ? {
        ...POKEBOTS_SOFTWARE_APPLICATION,
        operatingSystem: page.operatingSystem,
        downloadUrl: page.installers.map((installer) => new URL(installer.href, siteUrl).toString()),
      }
    : POKEBOTS_SOFTWARE_APPLICATION;
  const image = pageSocialImageMeta(DOWNLOAD_SOCIAL_IMAGE, siteUrl);

  return {
    meta: [
      { title },
      { name: "description", content: description },
      { property: "og:type", content: "website" },
      { property: "og:site_name", content: "Pokebots" },
      { property: "og:locale", content: "en_US" },
      { property: "og:url", content: url },
      { property: "og:title", content: title },
      { property: "og:description", content: description },
      ...image.openGraph,
      { name: "twitter:card", content: "summary_large_image" },
      { name: "twitter:site", content: OPENBOT_X_HANDLE },
      { name: "twitter:title", content: title },
      { name: "twitter:description", content: description },
      ...image.twitter,
      { "script:ld+json": application },
      { "script:ld+json": breadcrumbData(platform, siteUrl) },
      ...(page ? [{ "script:ld+json": faqStructuredData(page.faq) }] : []),
    ],
    links: [{ rel: "canonical", href: url }],
  };
}
