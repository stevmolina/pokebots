import {
  filterIncomingSdpCandidates,
  filterOutgoingSdpCandidates,
  isAlwaysUnusableAddress,
  isAlwaysUnusableCandidate,
  isPrivateNetworkAddress as isPackagePrivateNetworkAddress,
  isPrivateNetworkCandidate as isPackagePrivateNetworkCandidate,
  isRelayForbiddenAddress,
  parseIceCandidate,
  privateNetworkSdp as packagePrivateNetworkSdp,
  shouldAllowIncomingIceCandidate,
  shouldAllowOutgoingIceCandidate,
} from "@pokebots/team-client/ice-candidates";
import { describe, expect, it } from "vitest";
import {
  isPrivateNetworkAddress,
  isPrivateNetworkCandidate,
  privateNetworkSdp,
} from "./team-webrtc-private-network";

const candidate = (address: string, type: "host" | "srflx" | "prflx" | "relay" = "host", port = 50000): string =>
  `candidate:1 1 udp 2122260223 ${address} ${port} typ ${type}`;

describe("WebRTC ICE address and candidate filtering", () => {
  it("classifies all live-observed coturn-denied IPs and non-routable ranges as relay-forbidden", () => {
    const deniedAddresses = [
      // Live Contabo coturn 403 log entries (2026-12-18)
      "100.106.73.86",
      "169.254.102.248",
      "192.168.0.168",
      "172.20.0.2",
      // Additional non-routable / private ranges
      "10.0.0.1",
      "10.255.255.254",
      "172.16.0.1",
      "172.31.255.254",
      "192.168.255.254",
      "100.64.0.1",
      "100.127.255.254",
      "127.0.0.1",
      "127.255.255.254",
      "0.0.0.0",
      "192.0.0.1",
      "198.18.0.1",
      "224.0.0.1",
      "255.255.255.255",
      "::1",
      "::",
      "fe80::1",
      "fe80::1%en0",
      "[FE80::1%25en0]",
      "febf::1234",
      "fc00::1",
      "fd7a:115c:a1e0::1",
      "::ffff:192.168.0.168",
      "64:ff9b::10.0.0.1",
      "64:ff9b:1::1",
      "ff02::1",
      "f81d4fae-7dec-11d0-a765-00a0c91e6bf6.local",
      "laptop.local.",
    ];
    for (const address of deniedAddresses) {
      expect(isRelayForbiddenAddress(address), address).toBe(true);
    }

    const publicAddresses = [
      "203.0.113.5",
      "198.51.100.9",
      "100.63.255.254",
      "100.128.0.1",
      "172.15.255.255",
      "172.32.0.1",
      "192.167.1.1",
      "2001:db8::1",
      "2606:4700:4700::1111",
    ];
    for (const address of publicAddresses) {
      expect(isRelayForbiddenAddress(address), address).toBe(false);
      expect(isAlwaysUnusableAddress(address), address).toBe(false);
    }
  });

  it("identifies always-unusable link-local, loopback, unspecified, and multicast candidates", () => {
    for (const address of [
      "169.254.102.248",
      "127.0.0.1",
      "0.0.0.0",
      "224.0.0.251",
      "fe80::1",
      "fe80::a1b2%en0",
      "::1",
      "::",
      "::ffff:127.0.0.1",
      "ff02::fb",
    ]) {
      expect(isAlwaysUnusableAddress(address), address).toBe(true);
      expect(isAlwaysUnusableCandidate(candidate(address, "host")), address).toBe(true);
    }

    // RFC 1918, Tailscale CGNAT/ULA, and mDNS stay usable in `all` mode for LAN/Tailscale P2P.
    for (const peerP2p of [
      "192.168.0.168",
      "10.0.0.5",
      "172.20.0.2",
      "100.106.73.86",
      "fd7a:115c:a1e0::1",
      "abc.local",
    ]) {
      expect(isAlwaysUnusableAddress(peerP2p), peerP2p).toBe(false);
      expect(isAlwaysUnusableCandidate(candidate(peerP2p, "host")), peerP2p).toBe(false);
    }
  });

  it("enforces strict relay-mode outgoing and incoming candidate filtering without affecting public relays", () => {
    const publicRelay = candidate("203.0.113.5", "relay");
    const publicSrflx = candidate("198.51.100.9", "srflx");
    const publicHost = candidate("203.0.113.9", "host");
    const coturnDenied = [
      candidate("100.106.73.86", "host"),
      candidate("169.254.102.248", "host"),
      candidate("192.168.0.168", "host"),
      candidate("172.20.0.2", "host"),
      candidate("10.0.0.8", "host"),
      candidate("127.0.0.1", "host"),
      candidate("fe80::1", "host"),
      candidate("fc00::1", "host"),
      candidate("::1", "host"),
      candidate("device.local", "host"),
      candidate("192.168.0.168", "srflx"),
      candidate("10.0.0.8", "relay"),
    ];

    // Outgoing on a relay-only peer drops everything except valid non-forbidden `typ relay`.
    expect(shouldAllowOutgoingIceCandidate(publicRelay, "relay", false)).toBe(true);
    expect(shouldAllowOutgoingIceCandidate(publicSrflx, "relay", false)).toBe(false);
    expect(shouldAllowOutgoingIceCandidate(publicHost, "relay", false)).toBe(false);
    for (const line of coturnDenied) {
      expect(shouldAllowOutgoingIceCandidate(line, "relay", false), line).toBe(false);
      expect(shouldAllowIncomingIceCandidate(line, "relay", false), line).toBe(false);
    }

    // Incoming allows remote `relay` and public non-forbidden `srflx`/`host`, never private/local IPs.
    expect(shouldAllowIncomingIceCandidate(publicRelay, "relay", false)).toBe(true);
    expect(shouldAllowIncomingIceCandidate(publicSrflx, "relay", false)).toBe(true);
    expect(shouldAllowIncomingIceCandidate(publicHost, "relay", false)).toBe(true);
  });

  it("strips link-local and loopback in normal `all` mode while keeping LAN and Tailscale P2P", () => {
    const sdp = [
      "v=0",
      "m=application 9 UDP/DTLS/SCTP webrtc-datachannel",
      "a=fingerprint:sha-256 AA:BB",
      `a=${candidate("169.254.102.248", "host")}`,
      `a=${candidate("fe80::1", "host")}`,
      `a=${candidate("127.0.0.1", "host")}`,
      `a=${candidate("::1", "host")}`,
      `a=${candidate("192.168.0.168", "host")}`,
      `a=${candidate("100.106.73.86", "host")}`,
      `a=${candidate("172.20.0.2", "host")}`,
      `a=${candidate("fd7a:115c:a1e0::1", "host")}`,
      `a=${candidate("peer.local", "host")}`,
      `a=${candidate("203.0.113.5", "relay")}`,
    ].join("\r\n");

    const filteredOut = filterOutgoingSdpCandidates(sdp, "all", false);
    const filteredIn = filterIncomingSdpCandidates(sdp, "all", false);
    expect(filteredOut).toBe(filteredIn);
    expect(filteredOut).not.toContain("169.254.102.248");
    expect(filteredOut).not.toContain("fe80::1");
    expect(filteredOut).not.toContain(" 127.0.0.1 ");
    expect(filteredOut).not.toContain(" ::1 ");
    expect(filteredOut).toContain("192.168.0.168");
    expect(filteredOut).toContain("100.106.73.86");
    expect(filteredOut).toContain("172.20.0.2");
    expect(filteredOut).toContain("fd7a:115c:a1e0::1");
    expect(filteredOut).toContain("peer.local");
    expect(filteredOut).toContain("203.0.113.5");
    expect(filteredOut).toContain("a=fingerprint:sha-256 AA:BB");

    const relayIn = filterIncomingSdpCandidates(sdp, "relay", false);
    expect(relayIn).toContain("203.0.113.5");
    for (const blocked of [
      "169.254.102.248",
      "fe80::1",
      "127.0.0.1",
      "::1",
      "192.168.0.168",
      "100.106.73.86",
      "172.20.0.2",
      "fd7a:115c:a1e0::1",
      "peer.local",
    ]) {
      expect(relayIn).not.toContain(blocked === "::1" ? " ::1 " : blocked);
    }
  });

  it("preserves privateNetwork: true filtering semantics exactly", () => {
    const sdp = [
      "v=0",
      "m=application 9 UDP/DTLS/SCTP webrtc-datachannel",
      `a=${candidate("192.168.0.168", "host")}`,
      `a=${candidate("10.0.0.4", "host")}`,
      `a=${candidate("172.20.0.2", "host")}`,
      `a=${candidate("100.106.73.86", "host")}`,
      `a=${candidate("fc00::1", "host")}`,
      `a=${candidate("fd7a:115c:a1e0::1", "host")}`,
      `a=${candidate("peer.local", "host")}`,
      `a=${candidate("169.254.102.248", "host")}`,
      `a=${candidate("fe80::1", "host")}`,
      `a=${candidate("127.0.0.1", "host")}`,
      `a=${candidate("::1", "host")}`,
      `a=${candidate("203.0.113.5", "host")}`,
      `a=${candidate("203.0.113.5", "srflx")}`,
      `a=${candidate("203.0.113.5", "relay")}`,
    ].join("\r\n");

    const filtered = privateNetworkSdp(sdp);
    expect(filtered).toBe(packagePrivateNetworkSdp(sdp));
    expect(filterOutgoingSdpCandidates(sdp, "all", true)).toBe(filtered);
    expect(filterIncomingSdpCandidates(sdp, "relay", true)).toBe(filtered);
    expect(filtered).toContain("192.168.0.168");
    expect(filtered).toContain("10.0.0.4");
    expect(filtered).toContain("172.20.0.2");
    expect(filtered).toContain("100.106.73.86");
    expect(filtered).toContain("fc00::1");
    expect(filtered).toContain("fd7a:115c:a1e0::1");
    expect(filtered).toContain("peer.local");
    expect(filtered).not.toContain("169.254.102.248");
    expect(filtered).not.toContain("fe80::1");
    expect(filtered).not.toContain(" 127.0.0.1 ");
    expect(filtered).not.toContain(" ::1 ");
    expect(filtered).not.toContain("203.0.113.5");

    expect(isPrivateNetworkAddress("100.106.73.86")).toBe(true);
    expect(isPrivateNetworkAddress("169.254.102.248")).toBe(false);
    expect(isPrivateNetworkAddress("127.0.0.1")).toBe(false);
    expect(isPackagePrivateNetworkAddress("fd7a:115c:a1e0::1")).toBe(true);
    expect(isPrivateNetworkCandidate(candidate("192.168.0.168", "relay"))).toBe(false);
    expect(isPackagePrivateNetworkCandidate(candidate("192.168.0.168", "host"))).toBe(true);
    expect(parseIceCandidate(`a=${candidate("203.0.113.5", "relay")}`)).toEqual({
      address: "203.0.113.5",
      type: "relay",
    });
  });
});
