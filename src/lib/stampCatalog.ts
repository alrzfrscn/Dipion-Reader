import { create } from "zustand";
import { groups } from "./data";
import type { Stamp, UserStamp } from "./types";

interface StampCatalog {
  loaded: boolean;
  stamps: Stamp[];
  userStamps: UserStamp[];
}

/**
 * Factory and imported stamps are ~570 kB of JSON, so they load after first
 * paint. Every accessor below is safe before the load: it just sees nothing.
 */
export const useStampCatalog = create<StampCatalog>(() => ({ loaded: false, stamps: [], userStamps: [] }));

let loading: Promise<void> | null = null;

export function loadStampCatalog(): Promise<void> {
  if (useStampCatalog.getState().loaded) return Promise.resolve();
  loading ??= Promise.all([import("../data/stamps.json"), import("../data/user_stamps.json")]).then(
    ([factory, user]) => {
      const stamps = (factory.default.stamps as unknown as Stamp[]).filter(
        (stamp): stamp is Stamp => stamp.imageUrl !== null,
      );
      useStampCatalog.setState({
        loaded: true,
        stamps,
        userStamps: (user.default.stamps as unknown as UserStamp[]) ?? [],
      });
    },
  );
  return loading;
}

export function factoryStamps(): Stamp[] {
  return useStampCatalog.getState().stamps;
}

export function stampById(id: string): Stamp | undefined {
  return useStampCatalog.getState().stamps.find((stamp) => stamp.id === id);
}

export function userStampById(id: string): UserStamp | undefined {
  return useStampCatalog.getState().userStamps.find((stamp) => stamp.id === id);
}

export function stampsOfGroup(groupSlug: string): Stamp[] {
  return useStampCatalog.getState().stamps.filter((stamp) => stamp.groupSlug === groupSlug);
}

/** Stamp groups in factory order, joined with their localized captions. */
export function stampGroups() {
  const seen: { slug: string; name: string; de: string; count: number }[] = [];
  for (const group of groups) {
    const own = stampsOfGroup(group.slug);
    if (own.length > 0) {
      seen.push({
        slug: group.slug,
        name: group.captions.en,
        de: group.captions.de,
        count: own.length,
      });
    }
  }
  return seen;
}
