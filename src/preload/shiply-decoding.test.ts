import { describe, expect, it } from "vitest";
import { decodeShiplyStartFromMain, decodeShiplyStatusFromMain } from "./shiply-decoding";

describe("the shiply answers of main", () => {
  it("drop a field that the contract does not name, such as a token", () => {
    const status = decodeShiplyStatusFromMain({ state: "linked", accessToken: "shl_secret" });
    expect(JSON.stringify(status)).not.toContain("shl_secret");
  });

  it("refuse a link that is not https and an unknown state", () => {
    expect(() => decodeShiplyStatusFromMain({ state: "linking", verificationUrl: "javascript:x" })).toThrow();
    expect(() => decodeShiplyStartFromMain({ state: "approved", approval: "apv_secret" })).toThrow();
  });
});
