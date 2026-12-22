import mascotBlue from "@pokebots/brand/assets/pokebots/blue.webp";
import mascotMint from "@pokebots/brand/assets/pokebots/mint.webp";
import mascotOrange from "@pokebots/brand/assets/pokebots/orange.webp";
import mascotPurple from "@pokebots/brand/assets/pokebots/purple.webp";
import mascotDesign from "./assets/pokebots/design.webp";
import mascotDev from "./assets/pokebots/dev.webp";
import extraAnalyst from "./assets/pokebots/lab-analyst.webp";
import extraAstronaut from "./assets/pokebots/lab-astronaut.webp";
import extraBarista from "./assets/pokebots/lab-barista.webp";
import extraBuilder from "./assets/pokebots/lab-builder.webp";
import extraChef from "./assets/pokebots/lab-chef.webp";
import extraCoral from "./assets/pokebots/lab-coral.webp";
import extraData from "./assets/pokebots/lab-data.webp";
import extraDetective from "./assets/pokebots/lab-detective.webp";
import extraDoctor from "./assets/pokebots/lab-doctor.webp";
import extraFinance from "./assets/pokebots/lab-finance.webp";
import extraGamer from "./assets/pokebots/lab-gamer.webp";
import extraGardener from "./assets/pokebots/lab-gardener.webp";
import extraGrape from "./assets/pokebots/lab-grape.webp";
import extraLegal from "./assets/pokebots/lab-legal.webp";
import extraLilac from "./assets/pokebots/lab-lilac.webp";
import extraLime from "./assets/pokebots/lab-lime.webp";
import extraMessenger from "./assets/pokebots/lab-messenger.webp";
import extraMint from "./assets/pokebots/lab-mint.webp";
import extraMusician from "./assets/pokebots/lab-musician.webp";
import extraNight from "./assets/pokebots/lab-night.webp";
import extraOrange from "./assets/pokebots/lab-orange.webp";
import extraPeach from "./assets/pokebots/lab-peach.webp";
import extraPhotographer from "./assets/pokebots/lab-photographer.webp";
import extraPink from "./assets/pokebots/lab-pink.webp";
import extraPlanner from "./assets/pokebots/lab-planner.webp";
import extraScientist from "./assets/pokebots/lab-scientist.webp";
import extraSecurity from "./assets/pokebots/lab-security.webp";
import extraSky from "./assets/pokebots/lab-sky.webp";
import extraSleepy from "./assets/pokebots/lab-sleepy.webp";
import extraSunny from "./assets/pokebots/lab-sunny.webp";
import extraTeacher from "./assets/pokebots/lab-teacher.webp";
import extraTeal from "./assets/pokebots/lab-teal.webp";
import extraTranslator from "./assets/pokebots/lab-translator.webp";
import extraTraveler from "./assets/pokebots/lab-traveler.webp";
import extraWizard from "./assets/pokebots/lab-wizard.webp";
import extraWriter from "./assets/pokebots/lab-writer.webp";
import mascotMarketing from "./assets/pokebots/marketing.webp";
import mascotOps from "./assets/pokebots/ops.webp";
import mascotResearch from "./assets/pokebots/research.webp";
import mascotSales from "./assets/pokebots/sales.webp";
import mascotSupport from "./assets/pokebots/support.webp";

export const POKEBOTS_MASCOTS = [
  { seed: "pokebots:plush:blue", src: mascotBlue },
  { seed: "pokebots:plush:dev", src: mascotDev },
  { seed: "pokebots:plush:design", src: mascotDesign },
  { seed: "pokebots:plush:research", src: mascotResearch },
  { seed: "pokebots:plush:sales", src: mascotSales },
  { seed: "pokebots:plush:marketing", src: mascotMarketing },
  { seed: "pokebots:plush:ops", src: mascotOps },
  { seed: "pokebots:plush:support", src: mascotSupport },
  { seed: "pokebots:plush:orange", src: mascotOrange },
  { seed: "pokebots:plush:mint", src: mascotMint },
  { seed: "pokebots:plush:purple", src: mascotPurple },
  { seed: "pokebots:plush:sunny", src: extraSunny },
  { seed: "pokebots:plush:coral", src: extraCoral },
  { seed: "pokebots:plush:teal", src: extraTeal },
  { seed: "pokebots:plush:lilac", src: extraLilac },
  { seed: "pokebots:plush:mint-scarf", src: extraMint },
  { seed: "pokebots:plush:pink", src: extraPink },
  { seed: "pokebots:plush:orange-hat", src: extraOrange },
  { seed: "pokebots:plush:grape", src: extraGrape },
  { seed: "pokebots:plush:lime", src: extraLime },
  { seed: "pokebots:plush:sky", src: extraSky },
  { seed: "pokebots:plush:peach", src: extraPeach },
  { seed: "pokebots:plush:night", src: extraNight },
  { seed: "pokebots:plush:chef", src: extraChef },
  { seed: "pokebots:plush:writer", src: extraWriter },
  { seed: "pokebots:plush:analyst", src: extraAnalyst },
  { seed: "pokebots:plush:finance", src: extraFinance },
  { seed: "pokebots:plush:legal", src: extraLegal },
  { seed: "pokebots:plush:teacher", src: extraTeacher },
  { seed: "pokebots:plush:scientist", src: extraScientist },
  { seed: "pokebots:plush:musician", src: extraMusician },
  { seed: "pokebots:plush:photographer", src: extraPhotographer },
  { seed: "pokebots:plush:gardener", src: extraGardener },
  { seed: "pokebots:plush:astronaut", src: extraAstronaut },
  { seed: "pokebots:plush:detective", src: extraDetective },
  { seed: "pokebots:plush:builder", src: extraBuilder },
  { seed: "pokebots:plush:doctor", src: extraDoctor },
  { seed: "pokebots:plush:gamer", src: extraGamer },
  { seed: "pokebots:plush:traveler", src: extraTraveler },
  { seed: "pokebots:plush:sleepy", src: extraSleepy },
  { seed: "pokebots:plush:barista", src: extraBarista },
  { seed: "pokebots:plush:wizard", src: extraWizard },
  { seed: "pokebots:plush:data", src: extraData },
  { seed: "pokebots:plush:messenger", src: extraMessenger },
  { seed: "pokebots:plush:planner", src: extraPlanner },
  { seed: "pokebots:plush:security", src: extraSecurity },
  { seed: "pokebots:plush:translator", src: extraTranslator },
];

export const DEFAULT_MASCOT = "pokebots:plush:dev";

export function mascotForSeed(seed: string) {
  return POKEBOTS_MASCOTS.find((item) => item.seed === seed);
}
