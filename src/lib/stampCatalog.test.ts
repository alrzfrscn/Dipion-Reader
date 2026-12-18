import { beforeAll, describe, expect, it } from "vitest";
import { factoryStamps, loadStampCatalog, stampById, stampGroups, useStampCatalog } from "./stampCatalog";

describe("studio stamp catalogue", () => {
  beforeAll(async () => {
    await loadStampCatalog();
  });

  it("loads 98 unique 4x studio-vector stamps", () => {
    const stamps = factoryStamps();
    expect(stamps).toHaveLength(98);
    expect(stamps[0]?.id).toBe("stamp-status-approved");
    expect(new Set(stamps.map((stamp) => stamp.id)).size).toBe(98);

    for (const stamp of stamps) {
      expect(stamp.imageUrl).toBe(`/assets/stamps/${stamp.groupSlug}/${stamp.id}.png`);
      expect(stamp.imageUrl).toMatch(/^\/assets\/stamps\/[a-z]+\/stamp-[a-z0-9-]+\.png$/);
      expect(stamp.artSource).toBe("studio-vector");
      expect(stamp.title.en.trim().length).toBeGreaterThan(0);
      expect(stamp.width).toBeGreaterThan(0);
      expect(stamp.height).toBeGreaterThan(0);
      expect(stamp.assetWidth).toBe(stamp.width * 4);
      expect(stamp.assetHeight).toBe(stamp.height * 4);
    }
  });

  it("has no imported user stamps", () => {
    expect(useStampCatalog.getState().userStamps).toHaveLength(0);
  });

  it("reports the seven groups with counts matching the stamps", () => {
    const groups = stampGroups();
    expect(groups.map((group) => group.slug)).toEqual([
      "status",
      "office",
      "study",
      "marks",
      "numbers",
      "pointers",
      "priority",
    ]);
    expect(groups.map((group) => group.count)).toEqual([16, 12, 16, 16, 16, 12, 10]);
    expect(groups.reduce((sum, group) => sum + group.count, 0)).toBe(factoryStamps().length);
    for (const group of groups) {
      expect(group.name.trim().length).toBeGreaterThan(0);
      expect(factoryStamps().filter((stamp) => stamp.groupSlug === group.slug)).toHaveLength(group.count);
    }
    expect(stampById("stamp-numbers-10")?.title.en).toBe("10");
  });
});
