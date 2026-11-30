// A stand-in for the Keeper Secrets Manager SDK behind `KeeperKsmClient`, for `keeper-driver-e2e.ts`.
// It reads the devices that the fake Commander made (`ksm.json` in the state folder): a token works once
// and only while its device is in the application, and a device config reads only while its device
// is there. So a device that the Mac removes stops reading, and the others go on. No network.

import { randomBytes } from "node:crypto";
import type { DynamicRecord } from "@pokebots/contracts/runtime-values";
import type { KeeperKsmClient, KeeperKsmRead, KeeperKsmRecord } from "../../src/main/password-managers/keeper-ksm";
import { FAKE_KEEPER_UID, readKsmState, saveKsmState } from "./fake-commander";

export const FAKE_KSM_LOGIN_PASSWORD = "e2e-Ksm-Example-Password!";
export const FAKE_KSM_TOTP = "654321";
const FOLDER_UID = "FakeSharedFolderUid0001";

/** The records that the application can read: one login, one note with no password, and a bad uid. */
function records(): KeeperKsmRecord[] {
  return [
    {
      recordUid: FAKE_KEEPER_UID,
      folderUid: FOLDER_UID,
      revision: 3,
      data: {
        title: "Example",
        type: "login",
        fields: [
          { type: "login", value: ["ada"] },
          { type: "password", value: [FAKE_KSM_LOGIN_PASSWORD] },
          { type: "url", value: ["https://example.com/login"] },
          { type: "oneTimeCode", value: ["otpauth://totp/Example?secret=JBSWY3DPEHPK3PXP"] },
        ],
        custom: [],
      },
    },
    {
      recordUid: "NoPasswordRecordUid001",
      folderUid: FOLDER_UID,
      revision: 1,
      data: { title: "A note", type: "encryptedNotes", fields: [{ type: "note", value: ["text"] }] },
    },
    {
      recordUid: "bad uid!",
      folderUid: FOLDER_UID,
      revision: 1,
      data: { title: "Bad", type: "login", fields: [{ type: "password", value: ["x"] }] },
    },
  ];
}

/** The calls, without secrets: which device read, and whether it could. */
export interface FakeKsmCall {
  op: "redeem" | "read" | "totp";
  ok: boolean;
}

export function fakeKsmClient(state: string, calls: FakeKsmCall[] = []): KeeperKsmClient {
  const read = (config: DynamicRecord, uids?: readonly string[]): KeeperKsmRead => {
    const ksm = readKsmState(state);
    const known = Object.values(ksm.clients).some((client) => client.clientId === config.clientId);
    calls.push({ op: "read", ok: known });
    // As Keeper answers a device that the application no longer has.
    if (!known) throw new Error('{"error":"access_denied","message":"Unable to validate application access"}');
    const shared = ksm.share ? records() : [];
    return {
      config,
      records: uids ? shared.filter((record) => uids.includes(record.recordUid)) : shared,
      folders: uids || !ksm.share ? [] : [{ folderUid: FOLDER_UID, name: "Shared with Pokebots" }],
    };
  };
  return {
    redeem: async (token) => {
      const ksm = readKsmState(state);
      const entry = Object.entries(ksm.clients).find(([, client]) => client.token === token && !client.clientId);
      calls.push({ op: "redeem", ok: entry !== undefined });
      if (!entry) throw new Error("Signature is invalid");
      const [name, client] = entry;
      const clientId = `fake-ksm-client-${randomBytes(12).toString("hex")}`;
      saveKsmState(state, { ...ksm, clients: { ...ksm.clients, [name]: { ...client, clientId } } });
      const config = {
        hostname: "keepersecurity.com",
        clientId,
        privateKey: `fake-ksm-private-${randomBytes(12).toString("hex")}`,
        appKey: `fake-ksm-app-${randomBytes(12).toString("hex")}`,
      };
      return read(config);
    },
    read: async (config, uids) => read(config, uids),
    totp: async (uri) => {
      calls.push({ op: "totp", ok: uri.startsWith("otpauth://") });
      return uri.startsWith("otpauth://") ? FAKE_KSM_TOTP : null;
    },
  };
}
