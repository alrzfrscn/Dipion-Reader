import { describe, expect, it } from "vitest";
import { dirtyOthersCount, needsDirtyConfirm } from "./tabClose";

describe("needsDirtyConfirm", () => {
  it("requires confirmation for a dirty tab", () => {
    expect(needsDirtyConfirm({ dirty: true })).toBe(true);
  });

  it("closes a clean tab immediately with no confirmation", () => {
    expect(needsDirtyConfirm({ dirty: false })).toBe(false);
  });

  it("treats a missing tab as clean", () => {
    expect(needsDirtyConfirm(undefined)).toBe(false);
  });
});

describe("dirtyOthersCount", () => {
  const tabs = [
    { id: "a", dirty: true },
    { id: "b", dirty: false },
    { id: "c", dirty: true },
  ];

  it("counts only dirty tabs other than the one kept", () => {
    expect(dirtyOthersCount(tabs, "a")).toBe(1);
    expect(dirtyOthersCount(tabs, "b")).toBe(2);
  });

  it("is zero when every other tab is clean", () => {
    expect(dirtyOthersCount([{ id: "a", dirty: false }, { id: "b", dirty: false }], "a")).toBe(0);
  });
});
