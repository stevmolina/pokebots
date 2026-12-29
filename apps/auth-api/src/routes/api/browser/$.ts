import { createFileRoute } from "@tanstack/solid-router";
import { handleBrowserApi } from "../../../server/browser-api";
import { readHostLogo } from "../../../server/host-logo";
import {
  hostedServerErrorResponse,
  requestAccountAttribution,
  requestAuthService,
  requestAvatarBucket,
  requestBillingService,
  requestCompanySignIn,
  requestHostedServerService,
  requestHostedSiteService,
  requestIntegrationLinkFinish,
  requestIntegrationLinkStart,
  requestIntegrationToken,
  requestManagedVoice,
  requestRemoteControlPlane,
  requestTeamInviteEmailDelivery,
  requestWorkosSignIn,
  requestWorkosSignInEnabled,
} from "../../../server/request-auth";
import { requestSourceIp } from "../../../server/source-ip";

function handle({ request }: { request: Request }) {
  return handleBrowserApi(request, {
    auth: requestAuthService(),
    remote: requestRemoteControlPlane(),
    companySignIn: requestCompanySignIn,
    workosSignIn: requestWorkosSignIn,
    workosEnabled: requestWorkosSignInEnabled(),
    hostLogo: (hostId, version) => readHostLogo(requestAvatarBucket(), hostId, version),
    hosting: requestHostedServerService,
    inviteEmailDelivery: requestTeamInviteEmailDelivery,
    attribution: requestAccountAttribution,
    billing: requestBillingService,
    integrationLinkStart: requestIntegrationLinkStart,
    integrationLinkFinish: requestIntegrationLinkFinish,
    integrationToken: requestIntegrationToken,
    managedVoice: requestManagedVoice,
    avatarBucket: requestAvatarBucket,
    hostedSites: requestHostedSiteService,
    sourceIp: requestSourceIp,
    errorResponse: hostedServerErrorResponse,
  });
}

export const Route = createFileRoute("/api/browser/$")({ server: { handlers: { ANY: handle } } });
