import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import Ajv2020 from 'ajv/dist/2020';

const root = resolve(__dirname, '../..');

function loadJson(rel: string) {
  return JSON.parse(readFileSync(resolve(root, rel), 'utf8'));
}

function makeAjv() {
  return new Ajv2020({ allErrors: true, strict: false, allowUnionTypes: true });
}

describe('Authoring Core contracts', () => {
  it('validates minimal UDM example against udm.schema.json', () => {
    const schema = loadJson('contracts/udm.schema.json');
    const example = loadJson('contracts/examples/udm-minimal.json');
    const ajv = makeAjv();
    const validate = ajv.compile(schema);
    const ok = validate(example);
    expect(validate.errors ?? []).toEqual([]);
    expect(ok).toBe(true);
  });

  it('rejects UDM missing required fields', () => {
    const schema = loadJson('contracts/udm.schema.json');
    const ajv = makeAjv();
    const validate = ajv.compile(schema);
    const bad = { schemaVersion: 'udm@1.0.0' };
    const ok = validate(bad);
    expect(ok).toBe(false);
    expect((validate.errors ?? []).some((e) => e.keyword === 'required')).toBe(true);
  });

  it('validates EditOp batch example against editop.schema.json', () => {
    const schema = loadJson('contracts/editop.schema.json');
    const example = loadJson('contracts/examples/editop-batch.json');
    const ajv = makeAjv();
    const validate = ajv.compile(schema);
    const ok = validate(example);
    expect(validate.errors ?? []).toEqual([]);
    expect(ok).toBe(true);
  });

  it('rejects EditOp with unknown op', () => {
    const schema = loadJson('contracts/editop.schema.json');
    const ajv = makeAjv();
    const validate = ajv.compile(schema);
    const bad = {
      version: 'editop@1',
      ops: [{ op: 'freeText', node: '01J00000000000000000000002', text: 'oops' }],
    };
    const ok = validate(bad);
    expect(ok).toBe(false);
  });

  it('rejects replaceText with invalid range', () => {
    const schema = loadJson('contracts/editop.schema.json');
    const ajv = makeAjv();
    const validate = ajv.compile(schema);
    const bad = {
      version: 'editop@1',
      ops: [
        {
          op: 'replaceText',
          node: '01J00000000000000000000002',
          range: [0],
          text: 'x',
        },
      ],
    };
    const ok = validate(bad);
    expect(ok).toBe(false);
  });
});
