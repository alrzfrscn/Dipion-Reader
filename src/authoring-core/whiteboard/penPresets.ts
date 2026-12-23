import type { InkTool } from '../ink/inkEngine';

export type PenStyleId = 'round' | 'pencil' | 'marker' | 'chisel' | 'fountain';

export type PenPresetGroup = 'nastaliq' | 'calligraphy' | 'pen' | 'pencil' | 'marker';

export interface PenPreset {
  id: string;
  label: string;
  group: PenPresetGroup;
  tool: InkTool;
  style: PenStyleId;
  color: string;
  width: number;
  opacity: number;
  /** Nib angle in radians (used by chisel/nastaliq styles). */
  nibAngle?: number;
}

const NASTALIQ_NIB = (55 * Math.PI) / 180;

function n(id: string, label: string, color: string, width: number, opacity = 1, nibAngle = NASTALIQ_NIB): PenPreset {
  return { id, label, group: 'nastaliq', tool: 'pen', style: 'chisel', color, width, opacity, nibAngle };
}

function c(id: string, label: string, style: PenStyleId, color: string, width: number, opacity = 1, nibAngle?: number): PenPreset {
  return { id, label, group: 'calligraphy', tool: 'pen', style, color, width, opacity, nibAngle };
}

function p(id: string, label: string, style: PenStyleId, color: string, width: number, opacity = 1): PenPreset {
  return { id, label, group: 'pen', tool: 'pen', style, color, width, opacity };
}

function pc(id: string, label: string, color: string, width: number, opacity = 0.9): PenPreset {
  return { id, label, group: 'pencil', tool: 'pen', style: 'pencil', color, width, opacity };
}

function m(id: string, label: string, color: string, width: number, opacity = 0.35): PenPreset {
  return { id, label, group: 'marker', tool: 'highlighter', style: 'marker', color, width, opacity };
}

export const PEN_PRESETS: readonly PenPreset[] = [
  // Nastaliq / Persian calligraphy (36)
  n('nastaliq-ink-2', 'قلم نستعلیق مشکین نازک', '#1a1410', 2),
  n('nastaliq-ink-3', 'قلم نستعلیق مشکین', '#1a1410', 3),
  n('nastaliq-ink-4', 'قلم نستعلیق مشکین متوسط', '#1a1410', 4),
  n('nastaliq-ink-6', 'قلم نستعلیق مشکین ضخیم', '#1a1410', 6),
  n('nastaliq-ink-8', 'قلم نستعلیق مشکین خیلی ضخیم', '#1a1410', 8),
  n('nastaliq-brown-3', 'قلم نستعلیق قهوه‌ای', '#5b3a29', 3),
  n('nastaliq-brown-5', 'قلم نستعلیق قهوه‌ای ضخیم', '#5b3a29', 5),
  n('nastaliq-navy-3', 'قلم نستعلیق سرمه‌ای', '#1f2a44', 3),
  n('nastaliq-navy-5', 'قلم نستعلیق سرمه‌ای ضخیم', '#1f2a44', 5),
  n('nastaliq-green-3', 'قلم نستعلیق سبز', '#1f4d3a', 3),
  n('nastaliq-green-5', 'قلم نستعلیق سبز ضخیم', '#1f4d3a', 5),
  n('nastaliq-red-3', 'قلم نستعلیق شنگرف', '#8b1e1e', 3),
  n('nastaliq-red-5', 'قلم نستعلیق شنگرف ضخیم', '#8b1e1e', 5),
  n('nastaliq-gold-4', 'قلم نستعلیق زرین', '#9a6a1a', 4),
  n('nastaliq-gold-6', 'قلم نستعلیق زرین ضخیم', '#9a6a1a', 6),
  n('nastaliq-teal-3', 'قلم نستعلیق فیروزه‌ای', '#0f5e5e', 3),
  n('nastaliq-purple-3', 'قلم نستعلیق بنفش', '#4b2e6b', 3),
  n('nastaliq-rose-3', 'قلم نستعلیق گلی', '#8a3a5b', 3),
  n('nastaliq-gray-3', 'قلم نستعلیق دودی', '#4b5563', 3),
  n('nastaliq-saffron-4', 'قلم نستعلیق زعفرانی', '#b45309', 4),
  n('nastaliq-ink-2-soft', 'قلم نستعلیق مشکین ملایم', '#1a1410', 2, 0.75),
  n('nastaliq-ink-4-soft', 'قلم نستعلیق مشکین نیمه‌شفاف', '#1a1410', 4, 0.6),
  n('nastaliq-reed-3', 'قلم نی نستعلیق نازک', '#3d2b1f', 3),
  n('nastaliq-reed-5', 'قلم نی نستعلیق متوسط', '#3d2b1f', 5),
  n('nastaliq-reed-7', 'قلم نی نستعلیق ضخیم', '#3d2b1f', 7),
  n('nastaliq-reed-10', 'قلم نی نستعلیق مشکی', '#3d2b1f', 10),
  n('nastaliq-blue-3', 'قلم نستعلیق لاجوردی', '#1d4ed8', 3),
  n('nastaliq-blue-5', 'قلم نستعلیق لاجوردی ضخیم', '#1d4ed8', 5),
  n('nastaliq-olive-3', 'قلم نستعلیق زیتونی', '#556b2f', 3),
  n('nastaliq-copper-4', 'قلم نستعلیق مسی', '#8a4b2a', 4),
  n('nastaliq-steel-3', 'قلم نستعلیق فولادی', '#475569', 3),
  n('nastaliq-white-4', 'قلم نستعلیق سفید', '#f8fafc', 4),
  n('nastaliq-ink-12', 'قلم نستعلیق عنوان', '#1a1410', 12),
  n('nastaliq-red-7', 'قلم نستعلیق شنگرف عنوان', '#8b1e1e', 7),
  n('nastaliq-navy-7', 'قلم نستعلیق سرمه‌ای عنوان', '#1f2a44', 7),
  n('nastaliq-green-7', 'قلم نستعلیق سبز عنوان', '#1f4d3a', 7),

  // Other calligraphy (20)
  c('cal-felt-2', 'قلم خوشنویسی نازک', 'chisel', '#111827', 2, 1, (35 * Math.PI) / 180),
  c('cal-felt-4', 'قلم خوشنویسی متوسط', 'chisel', '#111827', 4, 1, (35 * Math.PI) / 180),
  c('cal-felt-6', 'قلم خوشنویسی ضخیم', 'chisel', '#111827', 6, 1, (35 * Math.PI) / 180),
  c('cal-flat-4', 'قلم تخت مشکی', 'chisel', '#111827', 4, 1, 0),
  c('cal-flat-6', 'قلم تخت مشکی ضخیم', 'chisel', '#111827', 6, 1, 0),
  c('cal-flat-blue-4', 'قلم تخت آبی', 'chisel', '#1d4ed8', 4, 1, 0),
  c('cal-flat-red-4', 'قلم تخت قرمز', 'chisel', '#b91c1c', 4, 1, 0),
  c('cal-flat-green-4', 'قلم تخت سبز', 'chisel', '#15803d', 4, 1, 0),
  c('cal-brush-3', 'قلم‌مو نازک', 'fountain', '#1f2937', 3, 0.95),
  c('cal-brush-5', 'قلم‌مو متوسط', 'fountain', '#1f2937', 5, 0.95),
  c('cal-brush-8', 'قلم‌مو ضخیم', 'fountain', '#1f2937', 8, 0.95),
  c('cal-brush-blue-5', 'قلم‌مو آبی', 'fountain', '#1e40af', 5, 0.95),
  c('cal-brush-red-5', 'قلم‌مو قرمز', 'fountain', '#991b1b', 5, 0.95),
  c('cal-brush-brown-5', 'قلم‌مو قهوه‌ای', 'fountain', '#6b3f2a', 5, 0.95),
  c('cal-brush-gold-5', 'قلم‌مو طلایی', 'fountain', '#a16207', 5, 0.95),
  c('cal-wide-10', 'قلم عریض مشکی', 'chisel', '#111827', 10, 1, (20 * Math.PI) / 180),
  c('cal-wide-14', 'قلم عریض عنوان', 'chisel', '#111827', 14, 1, (20 * Math.PI) / 180),
  c('cal-oblique-4', 'قلم مورب آبی', 'chisel', '#1e3a8a', 4, 1, (45 * Math.PI) / 180),
  c('cal-oblique-6', 'قلم مورب سبز', 'chisel', '#14532d', 6, 1, (45 * Math.PI) / 180),
  c('cal-oblique-4-red', 'قلم مورب قرمز', 'chisel', '#7f1d1d', 4, 1, (45 * Math.PI) / 180),

  // Pens (24)
  p('pen-fine-black', 'خودکار نازک مشکی', 'round', '#111827', 1.2),
  p('pen-med-black', 'خودکار مشکی', 'round', '#111827', 2),
  p('pen-bold-black', 'خودکار ضخیم مشکی', 'round', '#111827', 3.2),
  p('pen-fine-blue', 'خودکار نازک آبی', 'round', '#1d4ed8', 1.2),
  p('pen-med-blue', 'خودکار آبی', 'round', '#1d4ed8', 2),
  p('pen-bold-blue', 'خودکار ضخیم آبی', 'round', '#1d4ed8', 3.2),
  p('pen-fine-red', 'خودکار نازک قرمز', 'round', '#dc2626', 1.2),
  p('pen-med-red', 'خودکار قرمز', 'round', '#dc2626', 2),
  p('pen-bold-red', 'خودکار ضخیم قرمز', 'round', '#dc2626', 3.2),
  p('pen-fine-green', 'خودکار نازک سبز', 'round', '#15803d', 1.2),
  p('pen-med-green', 'خودکار سبز', 'round', '#15803d', 2),
  p('pen-med-purple', 'خودکار بنفش', 'round', '#7c3aed', 2),
  p('pen-med-teal', 'خودکار فیروزه‌ای', 'round', '#0f766e', 2),
  p('pen-med-orange', 'خودکار نارنجی', 'round', '#ea580c', 2),
  p('pen-med-brown', 'خودکار قهوه‌ای', 'round', '#7c4a2d', 2),
  p('pen-gel-white', 'ژل سفید', 'round', '#f8fafc', 2.4),
  p('pen-gel-gold', 'ژل طلایی', 'round', '#ca8a04', 2.2),
  p('pen-gel-silver', 'ژل نقره‌ای', 'round', '#94a3b8', 2.2),
  p('fountain-black', 'روان‌نویس مشکی', 'fountain', '#111827', 2.4),
  p('fountain-blue', 'روان‌نویس آبی', 'fountain', '#1e40af', 2.4),
  p('fountain-brown', 'روان‌نویس قهوه‌ای', 'fountain', '#5c3a21', 2.4),
  p('fountain-green', 'روان‌نویس سبز', 'fountain', '#166534', 2.4),
  p('fineliner-05', 'فاین‌لاینر 0.5', 'round', '#111827', 1),
  p('fineliner-08', 'فاین‌لاینر 0.8', 'round', '#111827', 1.8),

  // Pencils (20)
  pc('pencil-hb', 'مداد HB', '#4b5563', 1.4, 0.85),
  pc('pencil-2b', 'مداد 2B', '#374151', 1.8, 0.9),
  pc('pencil-4b', 'مداد 4B', '#1f2937', 2.4, 0.95),
  pc('pencil-6b', 'مداد 6B', '#111827', 3.2, 0.98),
  pc('pencil-8b', 'مداد 8B', '#0b0f14', 4.2, 1),
  pc('pencil-h', 'مداد H', '#6b7280', 1.1, 0.75),
  pc('pencil-2h', 'مداد 2H', '#9ca3af', 1, 0.65),
  pc('pencil-mech-05', 'مداد نوکی 0.5', '#4b5563', 1),
  pc('pencil-mech-07', 'مداد نوکی 0.7', '#4b5563', 1.4),
  pc('pencil-red', 'مداد قرمز', '#b91c1c', 1.8, 0.9),
  pc('pencil-blue', 'مداد آبی', '#1d4ed8', 1.8, 0.9),
  pc('pencil-green', 'مداد سبز', '#15803d', 1.8, 0.9),
  pc('pencil-yellow', 'مداد زرد', '#ca8a04', 2.2, 0.9),
  pc('pencil-orange', 'مداد نارنجی', '#ea580c', 2, 0.9),
  pc('pencil-brown', 'مداد قهوه‌ای', '#7c4a2d', 2, 0.9),
  pc('pencil-sepia', 'مداد سپیا', '#704214', 1.8, 0.88),
  pc('pencil-charcoal', 'زغال نازک', '#2b2b2b', 3.5, 0.85),
  pc('pencil-charcoal-thick', 'زغال ضخیم', '#1f1f1f', 6, 0.9),
  pc('pencil-white', 'مداد سفید', '#f3f4f6', 2.2, 0.95),
  pc('pencil-pastel-pink', 'پاستل صورتی', '#db2777', 3.2, 0.75),

  // Markers / highlighters (24)
  m('marker-yellow', 'هایلایتر زرد', '#fde047', 14, 0.35),
  m('marker-yellow-thin', 'هایلایتر زرد نازک', '#fde047', 8, 0.35),
  m('marker-green', 'هایلایتر سبز', '#86efac', 14, 0.35),
  m('marker-green-thin', 'هایلایتر سبز نازک', '#86efac', 8, 0.35),
  m('marker-blue', 'هایلایتر آبی', '#93c5fd', 14, 0.35),
  m('marker-blue-thin', 'هایلایتر آبی نازک', '#93c5fd', 8, 0.35),
  m('marker-pink', 'هایلایتر صورتی', '#f9a8d4', 14, 0.35),
  m('marker-pink-thin', 'هایلایتر صورتی نازک', '#f9a8d4', 8, 0.35),
  m('marker-orange', 'هایلایتر نارنجی', '#fdba74', 14, 0.35),
  m('marker-orange-thin', 'هایلایتر نارنجی نازک', '#fdba74', 8, 0.35),
  m('marker-purple', 'هایلایتر بنفش', '#c4b5fd', 14, 0.35),
  m('marker-lime', 'هایلایتر لیمویی', '#bef264', 14, 0.35),
  m('marker-cyan', 'هایلایتر فیروزه‌ای', '#67e8f9', 14, 0.35),
  m('marker-red', 'هایلایتر قرمز', '#fca5a5', 14, 0.35),
  m('marker-gray', 'هایلایتر خاکستری', '#cbd5e1', 14, 0.3),
  m('marker-mint', 'هایلایتر نعناعی', '#99f6e4', 14, 0.35),
  m('marker-peach', 'هایلایتر هلویی', '#fecaca', 14, 0.32),
  m('marker-lavender', 'هایلایتر یاسی', '#ddd6fe', 14, 0.32),
  m('marker-underline-yellow', 'خط‌کش زرد', '#fde047', 6, 0.45),
  m('marker-underline-green', 'خط‌کش سبز', '#86efac', 6, 0.45),
  m('marker-underline-blue', 'خط‌کش آبی', '#93c5fd', 6, 0.45),
  m('marker-underline-pink', 'خط‌کش صورتی', '#f9a8d4', 6, 0.45),
  m('marker-bold-yellow', 'هایلایتر زرد ضخیم', '#fde047', 24, 0.3),
  m('marker-bold-green', 'هایلایتر سبز ضخیم', '#86efac', 24, 0.3),
] as const;

export const DEFAULT_PEN_PRESET_ID = 'pen-med-black';

export function getPenPreset(id: string | undefined): PenPreset {
  if (!id) return PEN_PRESETS.find((p) => p.id === DEFAULT_PEN_PRESET_ID) ?? PEN_PRESETS[0];
  return PEN_PRESETS.find((p) => p.id === id) ?? PEN_PRESETS.find((p) => p.id === DEFAULT_PEN_PRESET_ID) ?? PEN_PRESETS[0];
}

export const PEN_GROUP_LABELS: Record<PenPresetGroup, string> = {
  nastaliq: 'نستعلیق / خوشنویسی فارسی',
  calligraphy: 'خوشنویسی و قلم‌مو',
  pen: 'خودکار و روان‌نویس',
  pencil: 'مداد',
  marker: 'هایلایتر و ماژیک',
};

export const PEN_GROUP_ORDER: PenPresetGroup[] = ['nastaliq', 'calligraphy', 'pen', 'pencil', 'marker'];
