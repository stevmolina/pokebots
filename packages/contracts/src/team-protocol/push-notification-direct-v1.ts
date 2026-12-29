// Frozen optional push-notification-direct-v1 wire contract.
//
// What it grants, recorded here because freezing it makes it permanent: a signed-in member's phone
// that advertises this capability gets a sealed alert when another member sends that member a direct
// message. The host sends it through the registration of the phone (`push-notifications-v1` for an
// iPhone, `push-notifications-android-v1` for an Android phone, `push-notifications-web-v1` for a web
// client). The seal names the sender as `directMemberId` and leaves `agentId` empty, so a tap opens
// that person and not an agent. A phone that does not advertise this capability gets none of these
// alerts. The sender's phones and the phones of other members get none. There is no new route.
// Widening any of it needs a second capability string.

export const PUSH_NOTIFICATION_DIRECT_CAPABILITY = "push-notification-direct-v1";
