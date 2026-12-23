import { describe, expect, it } from 'vitest';
import { DEFAULT_PEN_PRESET_ID, getPenPreset, PEN_GROUP_ORDER, PEN_PRESETS } from '../../src/authoring-core/whiteboard/penPresets';
import { createStroke } from '../../src/authoring-core/ink/inkEngine';

describe('whiteboard pen presets', () => {
  it('provides at least 120 presets with unique ids', () => {
    expect(PEN_PRESETS.length).toBeGreaterThanOrEqual(120);
    const ids = new Set(PEN_PRESETS.map((p) => p.id));
    expect(ids.size).toBe(PEN_PRESETS.length);
  });

  it('includes nastaliq presets and all groups', () => {
    const nastaliq = PEN_PRESETS.filter((p) => p.group === 'nastaliq');
    expect(nastaliq.length).toBeGreaterThanOrEqual(24);
    expect(nastaliq.some((p) => p.label.includes('نستعلیق'))).toBe(true);
    expect(nastaliq.every((p) => p.style === 'chisel')).toBe(true);
    for (const group of PEN_GROUP_ORDER) {
      expect(PEN_PRESETS.some((p) => p.group === group)).toBe(true);
    }
  });

  it('resolves default and fallback presets', () => {
    expect(getPenPreset(DEFAULT_PEN_PRESET_ID).id).toBe(DEFAULT_PEN_PRESET_ID);
    expect(getPenPreset('missing-id').id).toBe(DEFAULT_PEN_PRESET_ID);
  });

  it('keeps ink stroke style/opacity/nibAngle', () => {
    const preset = getPenPreset('nastaliq-ink-4');
    const stroke = createStroke({
      id: 's1',
      tool: preset.tool,
      color: preset.color,
      width: preset.width,
      style: preset.style,
      opacity: preset.opacity,
      nibAngle: preset.nibAngle,
      points: [{ x: 0, y: 0, t: 0, pressure: 0.5 }],
    });
    expect(stroke.style).toBe('chisel');
    expect(stroke.opacity).toBe(1);
    expect(typeof stroke.nibAngle).toBe('number');
    expect(stroke.color).toBe('#1a1410');
  });
});
