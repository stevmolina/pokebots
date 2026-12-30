import { describe, expect, it } from "vitest";
import { readWebSingleMachine, webShowsAllMachines, writeWebSingleMachine } from "./web-server-order";

describe("the browser machine view", () => {
  it("shows All machines even with one host until the user narrows to that host", () => {
    const hosts = [{ id: "machine-a" }];
    expect(webShowsAllMachines(hosts, "machine-a", null)).toBe(true);
    expect(webShowsAllMachines(hosts, "machine-a", "machine-a")).toBe(false);
  });

  it("uses All machines after access ends or a link opens a different connection", () => {
    const hosts = [{ id: "machine-a" }, { id: "machine-b" }];
    expect(webShowsAllMachines(hosts, "machine-b", "machine-a")).toBe(true);
    expect(webShowsAllMachines(hosts.slice(1), "machine-b", "machine-a")).toBe(true);
    expect(webShowsAllMachines([], undefined, "machine-a")).toBe(false);
  });

  it("starts on All machines and saves explicit choices for each account", () => {
    const values = new Map<string, string>();
    const storage = {
      getItem: (key: string) => values.get(key) ?? null,
      setItem: (key: string, value: string) => void values.set(key, value),
    };
    expect(readWebSingleMachine("first", storage)).toBeNull();
    writeWebSingleMachine("first", "machine-a", storage);
    expect(readWebSingleMachine("first", storage)).toBe("machine-a");
    expect(readWebSingleMachine("next", storage)).toBeNull();

    writeWebSingleMachine("first", null, storage);
    expect(readWebSingleMachine("first", storage)).toBeNull();
  });
});
