import { describe, expect, it } from "vitest";
import { submittedPerson, typedPeople } from "./shared-room";

const maria = { id: "maria", name: "Maria Gomez", tag: "1a2b", handle: null };

describe("the people field of a shared room", () => {
  it("keeps a space in a name, so the contact search continues", () => {
    expect(typedPeople("Maria ")).toEqual({ chip: null, text: "Maria " });
  });

  it("makes a chip from an address at a space, and from any text at a comma", () => {
    for (const address of ["@ana", "ana@example.com", "7K3M-Q9TD"])
      expect(typedPeople(`${address} `).chip?.invitee).toEqual({ address });
    expect(typedPeople("Maria Gomez,").chip?.invitee).toEqual({ address: "Maria Gomez" });
    expect(typedPeople(" ; ")).toEqual({ chip: null, text: "" });
  });

  it("takes the one matching contact at Done, else what is typed", () => {
    expect(submittedPerson("Maria G", [maria])?.invitee).toEqual({ contactId: "maria" });
    expect(submittedPerson("@ana", [])?.invitee).toEqual({ address: "@ana" });
    expect(submittedPerson("Maria", [maria, { ...maria, id: "other" }])?.invitee).toEqual({ address: "Maria" });
    expect(submittedPerson("", [maria])).toBeNull();
  });
});
