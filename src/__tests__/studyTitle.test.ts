import { describe, expect, it } from "vitest";
import { studyTitle } from "../studies";
import type { StudySchema } from "../types";

describe("studyTitle", () => {
  const schema = {
    id: "x", name: "X", short: "X", overlay: true, styles: [],
    inputs: [
      { kind: "choice", key: "idm", label: "IDM", default: "swing", options: ["swing"] },
      { kind: "bool", key: "force", label: "Force", default: false },
      { kind: "bool", key: "show_bos", label: "Show BOS", default: true, legend: false },
    ],
  } as unknown as StudySchema;

  it("prints input values but leaves out inputs marked legend: false", () => {
    expect(studyTitle(schema, "x", { idm: "swing", force: false, show_bos: true })).toBe("X swing off");
  });
});
