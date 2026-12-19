import groupsJson from "../data/groups.json";
import paperJson from "../data/paper_templates.json";
import presetsJson from "../data/presets.json";
import type { PaperBase, PaperCategory, PaperInk, PaperSize, PaperTemplate, Preset, ToolGroup } from "./types";

export const groups = groupsJson.groups as unknown as ToolGroup[];
export const presets = presetsJson.presets as unknown as Preset[];

interface PaperCatalog {
  version: number;
  sizes: PaperSize[];
  inks: PaperInk[];
  categories: { id: PaperCategory; label: string }[];
  templates: PaperBase[];
}

const catalog = paperJson as unknown as PaperCatalog;

export const paperCategories = catalog.categories;
export const paperInks = catalog.inks;
export const paperSizes = catalog.sizes;
export const paperBases = catalog.templates;

/** Legacy ids kept stable so saved workspaces and boot shortcuts keep working. */
const LEGACY_IDS: Record<string, string> = {
  "A4:blank": "paper-000",
  "A4:squared-5": "paper-001",
  "A4:millimeter-1": "paper-103",
};

const BASE_MARGIN_MM = 14;

export const paperTemplates: PaperTemplate[] = paperSizes.flatMap((size) =>
  paperBases.map((base) => {
    const name = `${size.id} ${base.name}`;
    const isLetter = size.id === "Letter";
    const units: PaperTemplate["units"] = isLetter ? "imperial" : "metric";
    return {
      id: LEGACY_IDS[`${size.id}:${base.id}`] ?? `paper-${size.id.toLowerCase()}-${base.id}`,
      index: 0,
      baseId: base.id,
      kind: base.kind,
      category: base.category,
      categoryLabel: catalog.categories.find((category) => category.id === base.category)?.label ?? base.category,
      subtitle: base.subtitle,
      style: base.style,
      styleLabel: base.styleLabel,
      group: base.group,
      isMetric: !isLetter,
      units,
      description: `${name} — ${base.subtitle}`,
      page: { size: size.id, landscape: false, widthMm: size.widthMm, heightMm: size.heightMm, count: 1 },
      bounds: base.kind === "blank"
        ? null
        : { left: BASE_MARGIN_MM, top: BASE_MARGIN_MM, right: BASE_MARGIN_MM, bottom: BASE_MARGIN_MM },
      grid: null,
      name,
      detail: base.subtitle,
    };
  }),
).map((template, index) => ({ ...template, index }));

export const groupById = new Map(groups.map((group) => [group.id, group]));

export const paperById = new Map(paperTemplates.map((template) => [template.id, template]));
const paperByBaseAndSize = new Map(
  paperTemplates.map((template) => [`${template.baseId}:${template.page.size}`, template]),
);

export function paperTemplateFor(baseId: string, sizeId: string): PaperTemplate | undefined {
  return paperByBaseAndSize.get(`${baseId}:${sizeId}`);
}

/** First page style used before the user has opened anything. */
export const DEFAULT_TEMPLATE_ID = paperTemplates.find((t) => t.id === "paper-000")?.id ?? paperTemplates[0].id;
