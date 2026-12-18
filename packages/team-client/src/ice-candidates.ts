/**
 * Pure WebRTC ICE candidate and SDP filtering helpers shared across browser, mobile, desktop
 * renderer, and Node callers without Node built-in dependencies.
 *
 * Filtering behavior by transport mode:
 * - `privateNetwork: true`: retains only private-network `typ host` candidates (RFC 1918,
 *   RFC 6598/Tailscale, unique-local IPv6, and `.local` mDNS names), removing public/STUN/TURN
 *   candidates so traffic stays on the local or private network.
 * - `iceTransportPolicy: "relay"` (when `!privateNetwork`): outgoing exchange keeps only valid
 *   `typ relay` candidates whose addresses are not TURN-forbidden; incoming filtering strips any
 *   candidate targeting private, CGNAT/Tailscale, Docker bridge, link-local, unique-local,
 *   loopback, multicast, unspecified, or `.local` mDNS addresses so coturn never rejects
 *   `CreatePermission` with `403`.
 * - `iceTransportPolicy: "all"` (when `!privateNetwork`): strips addresses that are never
 *   reachable across remote peers and always denied by coturn (`169.254.0.0/16` and `fe80::/10`
 *   link-local, `127.0.0.0/8` and `::1` loopback, `0.0.0.0/8` and `::` unspecified, and
 *   multicast/reserved ranges) while deliberately keeping RFC 1918, Tailscale (`100.64.0.0/10`),
 *   and `.local` mDNS candidates so same-LAN, same-bridge, and Tailscale direct P2P still succeed.
 */

export interface IceCandidateInfo {
  readonly address: string;
  readonly type: string;
}

/** Parses `candidate:...` (with optional `a=` SDP prefix) into its connection address and type. */
export function parseIceCandidate(candidate: string): IceCandidateInfo | null {
  const line = candidate.replace(/^a=/u, "").trim();
  if (!line.startsWith("candidate:")) return null;
  const fields = line.split(/\s+/u);
  const address = fields[4];
  if (!address) return null;
  const typIndex = fields.indexOf("typ", 5);
  const type = typIndex >= 5 ? fields[typIndex + 1] : undefined;
  if (!type) return null;
  return { address, type: type.toLowerCase() };
}

function normalizeAddress(address: string): string {
  const trimmed = address.trim().toLowerCase();
  const unbracketed = trimmed.startsWith("[") && trimmed.endsWith("]") ? trimmed.slice(1, -1) : trimmed;
  return unbracketed.includes(":") ? (unbracketed.split("%", 1)[0] ?? unbracketed) : unbracketed;
}

function isMdnsHostname(address: string): boolean {
  return address.endsWith(".local") || address.endsWith(".local.");
}

function parseIpv4Octets(address: string): readonly [number, number, number, number] | null {
  const parts = address.split(".");
  if (parts.length !== 4) return null;
  const octets: number[] = [];
  for (const part of parts) {
    if (!/^(?:0|[1-9]\d{0,2})$/u.test(part)) return null;
    const value = Number(part);
    if (value < 0 || value > 255) return null;
    octets.push(value);
  }
  const [a = 0, b = 0, c = 0, d = 0] = octets;
  return [a, b, c, d];
}

function parseIpv6Groups(address: string): readonly number[] | null {
  if (!address.includes(":")) return null;
  let text = address;
  const tail = /^(.+:)(\d{1,3}\.\d{1,3}\.\d{1,3}\.\d{1,3})$/u.exec(text);
  if (tail?.[1] && tail[2]) {
    const octets = parseIpv4Octets(tail[2]);
    if (!octets) return null;
    const hi = ((octets[0] << 8) | octets[1]).toString(16);
    const lo = ((octets[2] << 8) | octets[3]).toString(16);
    text = `${tail[1]}${hi}:${lo}`;
  }
  const doubleColonParts = text.split("::");
  if (doubleColonParts.length > 2) return null;
  const [head = "", rest] = doubleColonParts;
  const left = head ? head.split(":") : [];
  const right = rest ? rest.split(":") : [];
  if (doubleColonParts.length === 1) {
    if (left.length !== 8) return null;
  } else if (left.length + right.length >= 8) {
    return null;
  }
  const missing = doubleColonParts.length === 1 ? 0 : 8 - left.length - right.length;
  const rawGroups = [...left, ...Array.from({ length: missing }, () => "0"), ...right];
  const groups: number[] = [];
  for (const group of rawGroups) {
    if (!/^[0-9a-f]{1,4}$/u.test(group)) return null;
    groups.push(Number.parseInt(group, 16));
  }
  return groups.length === 8 ? groups : null;
}

function isAlwaysUnusableIpv4([a, b]: readonly [number, number, number, number]): boolean {
  // Unspecified (0.0.0.0/8), loopback (127.0.0.0/8), link-local (169.254.0.0/16), multicast/reserved (224+).
  return a === 0 || a === 127 || (a === 169 && b === 254) || a >= 224;
}

function isRelayForbiddenIpv4([a, b, c]: readonly [number, number, number, number]): boolean {
  if (isAlwaysUnusableIpv4([a, b, c, 0])) return true;
  if (a === 10) return true;
  if (a === 100 && b >= 64 && b <= 127) return true;
  if (a === 172 && b >= 16 && b <= 31) return true;
  if (a === 192 && b === 0 && c === 0) return true;
  if (a === 192 && b === 168) return true;
  return a === 198 && (b === 18 || b === 19);
}

function isAlwaysUnusableIpv6(groups: readonly number[]): boolean {
  const g0 = groups[0] ?? 0;
  // Unspecified `::` and loopback `::1`.
  if (groups.slice(0, 7).every((group) => group === 0) && (groups[7] ?? 0) <= 1) return true;
  // IPv4-mapped `::ffff:a.b.c.d`.
  if (groups.slice(0, 5).every((group) => group === 0) && groups[5] === 0xffff) {
    const g6 = groups[6] ?? 0;
    const g7 = groups[7] ?? 0;
    return isAlwaysUnusableIpv4([(g6 >> 8) & 0xff, g6 & 0xff, (g7 >> 8) & 0xff, g7 & 0xff]);
  }
  // Link-local `fe80::/10` and multicast `ff00::/8`.
  return (g0 & 0xffc0) === 0xfe80 || (g0 & 0xff00) === 0xff00;
}

function isRelayForbiddenIpv6(groups: readonly number[]): boolean {
  const g0 = groups[0] ?? 0;
  // `::` through `::ffff:ffff:ffff:ffff` (unspecified, loopback, IPv4-mapped), matching coturn config.
  if (groups.slice(0, 5).every((group) => group === 0)) return true;
  // NAT64 well-known (`64:ff9b::/96`) and local-use (`64:ff9b:1::/48`).
  if (
    g0 === 0x0064 &&
    groups[1] === 0xff9b &&
    ((groups[2] === 0 && groups[3] === 0 && groups[4] === 0 && groups[5] === 0) || groups[2] === 1)
  ) {
    return true;
  }
  // Unique-local (`fc00::/7`), link-local (`fe80::/10`), and multicast (`ff00::/8`).
  return (g0 & 0xfe00) === 0xfc00 || (g0 & 0xffc0) === 0xfe80 || (g0 & 0xff00) === 0xff00;
}

/**
 * Addresses that are never usable for remote ICE connectivity and are always rejected by TURN
 * servers: link-local (`169.254.0.0/16`, `fe80::/10`), loopback (`127.0.0.0/8`, `::1`),
 * unspecified (`0.0.0.0/8`, `::`), and multicast/reserved ranges.
 */
export function isAlwaysUnusableAddress(address: string): boolean {
  const normalized = normalizeAddress(address);
  const ipv4 = parseIpv4Octets(normalized);
  if (ipv4) return isAlwaysUnusableIpv4(ipv4);
  const ipv6 = parseIpv6Groups(normalized);
  return ipv6 ? isAlwaysUnusableIpv6(ipv6) : false;
}

/** Whether an ICE candidate targets an always-unusable local/link-local/loopback address. */
export function isAlwaysUnusableCandidate(candidate: string): boolean {
  const info = parseIceCandidate(candidate);
  return info ? isAlwaysUnusableAddress(info.address) : false;
}

/**
 * Addresses rejected by TURN/coturn `CreatePermission`: private RFC 1918 networks (`10.0.0.0/8`,
 * `172.16.0.0/12`, `192.168.0.0/16`), CGNAT/Tailscale (`100.64.0.0/10`), link-local
 * (`169.254.0.0/16`, `fe80::/10`), unique-local IPv6 (`fc00::/7`), loopback (`127.0.0.0/8`, `::1`),
 * unspecified (`0.0.0.0/8`, `::`), `.local` mDNS hostnames, and coturn-denied reserved/NAT64 ranges.
 */
export function isRelayForbiddenAddress(address: string): boolean {
  const normalized = normalizeAddress(address);
  if (!normalized) return false;
  if (isMdnsHostname(normalized)) return true;
  const ipv4 = parseIpv4Octets(normalized);
  if (ipv4) return isRelayForbiddenIpv4(ipv4);
  const ipv6 = parseIpv6Groups(normalized);
  return ipv6 ? isRelayForbiddenIpv6(ipv6) : false;
}

/**
 * Private IPv4 (RFC 1918), shared address space (RFC 6598, which Tailscale uses), unique local IPv6
 * (`fc00::/7`, including Tailscale `fd7a:115c:a1e0::/48`), and mDNS `.local` names. Link-local and
 * loopback addresses do not count because remote devices on a private network cannot reach them.
 */
export function isPrivateNetworkAddress(address: string): boolean {
  const normalized = normalizeAddress(address);
  if (isMdnsHostname(normalized)) return true;
  const ipv6 = parseIpv6Groups(normalized);
  if (ipv6) return ((ipv6[0] ?? 0) & 0xfe00) === 0xfc00;
  const ipv4 = parseIpv4Octets(normalized);
  if (!ipv4) return false;
  const [first, second] = ipv4;
  return (
    first === 10 ||
    (first === 172 && second >= 16 && second <= 31) ||
    (first === 192 && second === 168) ||
    (first === 100 && second >= 64 && second <= 127)
  );
}

/** Whether an ICE candidate line names a `typ host` address on a private network or an mDNS name. */
export function isPrivateNetworkCandidate(candidate: string): boolean {
  const info = parseIceCandidate(candidate);
  return info !== null && info.type === "host" && isPrivateNetworkAddress(info.address);
}

function filterSdpLines(sdp: string, keepCandidate: (line: string) => boolean): string {
  const lineEnding = sdp.includes("\r\n") ? "\r\n" : "\n";
  return sdp
    .split(/\r?\n/u)
    .filter((line) => !line.startsWith("a=candidate:") || keepCandidate(line))
    .join(lineEnding);
}

/** Removes the candidates of a session description that are not on a private network. */
export function privateNetworkSdp(sdp: string): string {
  return filterSdpLines(sdp, isPrivateNetworkCandidate);
}

/** Whether a gathered local ICE candidate should be signaled under the active transport mode. */
export function shouldAllowOutgoingIceCandidate(
  candidate: string,
  policy: RTCIceTransportPolicy,
  privateNetwork = false,
): boolean {
  if (privateNetwork) return isPrivateNetworkCandidate(candidate);
  const info = parseIceCandidate(candidate);
  if (!info) return false;
  if (policy === "relay") return info.type === "relay" && !isRelayForbiddenAddress(info.address);
  return !isAlwaysUnusableAddress(info.address);
}

/** Whether a received remote ICE candidate should be added under the active transport mode. */
export function shouldAllowIncomingIceCandidate(
  candidate: string,
  policy: RTCIceTransportPolicy,
  privateNetwork = false,
): boolean {
  if (privateNetwork) return isPrivateNetworkCandidate(candidate);
  const info = parseIceCandidate(candidate);
  if (!info) return false;
  if (policy === "relay") return !isRelayForbiddenAddress(info.address);
  return !isAlwaysUnusableAddress(info.address);
}

/** Strips disallowed outgoing `a=candidate:` lines from a local SDP before sending over Signal. */
export function filterOutgoingSdpCandidates(
  sdp: string,
  policy: RTCIceTransportPolicy,
  privateNetwork = false,
): string {
  return filterSdpLines(sdp, (line) => shouldAllowOutgoingIceCandidate(line, policy, privateNetwork));
}

/** Strips disallowed incoming `a=candidate:` lines from a remote SDP before applying it locally. */
export function filterIncomingSdpCandidates(
  sdp: string,
  policy: RTCIceTransportPolicy,
  privateNetwork = false,
): string {
  return filterSdpLines(sdp, (line) => shouldAllowIncomingIceCandidate(line, policy, privateNetwork));
}
