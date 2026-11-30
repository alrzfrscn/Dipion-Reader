import groupsJson from "../data/groups.json";
import paperJson from "../data/paper_templates.json";
import presetsJson from "../data/presets.json";
import type { PaperTemplate, Preset, ToolGroup } from "./types";

export const groups = groupsJson.groups as unknown as ToolGroup[];
export const presets = presetsJson.presets as unknown as Preset[];
export const paperTemplates = paperJson.templates as unknown as PaperTemplate[];
export const pdfTemplates = paperJson.pdfTemplates as { name: string; bytes: number; sha256: string; url: string }[];

export const groupById = new Map(groups.map((group) => [group.id, group]));
export const paperById = new Map(paperTemplates.map((template) => [template.id, template]));

/** First page style used before the user has opened anything. */
export const DEFAULT_TEMPLATE_ID = paperTemplates.find((t) => t.id === "paper-000")?.id ?? paperTemplates[0].id;

