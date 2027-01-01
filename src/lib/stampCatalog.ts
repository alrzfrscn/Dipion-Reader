import { create } from "zustand";
import { groups as legacyGroups } from "./data";
import type { Stamp, UserStamp } from "./types";

export interface StampGroup {
  slug: string;
  name: string;
  description?: string;
  count: number;
}

interface StampCatalog {
  loaded: boolean;
  stamps: Stamp[];
  userStamps: UserStamp[];
  groups: StampGroup[];
}

/** The catalogue loads after first paint; every accessor is safe before it lands. */
export const useStampCatalog = create<StampCatalog>(() => ({
  loaded: false,
  stamps: [],
  userStamps: [],
  groups: [],
}));

let loading: Promise<void> | null = null;

export function loadStampCatalog(): Promise<void> {
  if (useStampCatalog.getState().loaded) return Promise.resolve();
  loading ??= Promise.all([import("../data/stamps.json"), import("../data/user_stamps.json")])
    .then(([factory, user]) => {
      const stamps = (factory.default.stamps as unknown as Stamp[]).filter(
        (stamp): stamp is Stamp => stamp.imageUrl !== null,
      );
      useStampCatalog.setState({
        loaded: true,
        stamps,
        userStamps: (user.default.stamps as unknown as UserStamp[]) ?? [],
        groups: (factory.default.groups as unknown as StampGroup[] | undefined) ?? [],
      });
    })
    .catch((error) => {
      loading = null;
      throw error;
    });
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

/** Stamp groups in factory order, counting the stamps currently loaded for each. */
export function stampGroups(): StampGroup[] {
  const own = useStampCatalog.getState().groups;
  if (own.length > 0) {
    return own
      .map((group) => ({ ...group, count: stampsOfGroup(group.slug).length }))
      .filter((group) => group.count > 0);
  }
  return legacyGroups
    .map((group) => ({
      slug: group.slug,
      name: group.captions.en,
      count: stampsOfGroup(group.slug).length,
    }))
    .filter((group) => group.count > 0);
}
