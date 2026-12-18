import { describe, expect, it } from 'vitest';
import fs from 'node:fs';
import path from 'node:path';

function readJson(relPath: string): unknown {
  const abs = path.resolve(process.cwd(), relPath);
  const raw = fs.readFileSync(abs, 'utf8');
  return JSON.parse(raw);
}

describe('AI/MCP contract files', () => {
  it('mcp-tools.json parses and declares the expected tool names', () => {
    const doc = readJson('contracts/mcp-tools.json') as {
      version?: string;
      tools?: Array<{ name?: string; description?: string; inputSchema?: { $ref?: string } }>;
    };

    expect(doc.version).toBe('mcp-tools@1');
    expect(Array.isArray(doc.tools)).toBe(true);

    const names = (doc.tools ?? []).map((t) => t.name);
    expect(names).toEqual([
      'document.get',
      'document.applyEditOps',
      'document.search',
      'compute.evaluate',
      'verify.claim',
    ]);

    // Each tool must have a description and an inputSchema $ref into ai-tools.schema.json.
    for (const tool of doc.tools ?? []) {
      expect(typeof tool.description).toBe('string');
      expect((tool.description ?? '').length).toBeGreaterThan(10);
      expect(tool.inputSchema?.$ref).toMatch(/^https:\/\/authoring-core\.local\/contracts\/ai-tools\.schema\.json#\/\$defs\//);
    }

    const apply = (doc.tools ?? []).find((t) => t.name === 'document.applyEditOps');
    expect(apply?.inputSchema?.$ref).toBe(
      'https://authoring-core.local/contracts/ai-tools.schema.json#/$defs/documentApplyEditOpsInput',
    );
  });

  it('ai-tools.schema.json parses and defines payload schemas for each MCP tool', () => {
    const schema = readJson('contracts/ai-tools.schema.json') as {
      $schema?: string;
      $id?: string;
      title?: string;
      $defs?: Record<string, unknown>;
    };

    expect(schema.$schema).toBe('https://json-schema.org/draft/2020-12/schema');
    expect(schema.$id).toBe('https://authoring-core.local/contracts/ai-tools.schema.json');
    expect(typeof schema.title).toBe('string');

    const defs = schema.$defs ?? {};
    const expectedDefs = [
      'documentGetInput',
      'documentApplyEditOpsInput',
      'documentSearchInput',
      'computeEvaluateInput',
      'verifyClaimInput',
    ];
    for (const name of expectedDefs) {
      expect(defs[name]).toBeDefined();
      expect((defs[name] as { type?: string }).type).toBe('object');
    }
  });

  it('applyEditOps input references the canonical editop batch schema by $id', () => {
    const schema = readJson('contracts/ai-tools.schema.json') as {
      $defs?: {
        documentApplyEditOpsInput?: {
          properties?: { batch?: { $ref?: string; description?: string } };
          required?: string[];
        };
      };
    };

    const input = schema.$defs?.documentApplyEditOpsInput;
    expect(input).toBeDefined();
    expect(input?.required).toContain('documentId');
    expect(input?.required).toContain('batch');

    // The task requires applyEditOps to use editop batch schema ref by $id.
    expect(input?.properties?.batch?.$ref).toBe(
      'https://authoring-core.local/contracts/editop.schema.json#/$defs/editOpBatch',
    );
  });

  it('verify.claim input schema captures claim, kind, and evidence anchors', () => {
    const schema = readJson('contracts/ai-tools.schema.json') as {
      $defs?: {
        verifyClaimInput?: {
          required?: string[];
          properties?: {
            kind?: { enum?: string[] };
            evidence?: { items?: { properties?: { type?: { enum?: string[] } } } };
          };
        };
      };
    };

    const input = schema.$defs?.verifyClaimInput;
    expect(input?.required).toEqual(expect.arrayContaining(['documentId', 'claim', 'kind']));
    expect(input?.properties?.kind?.enum).toEqual(
      expect.arrayContaining(['math', 'units', 'formula', 'code', 'chemistry', 'citation', 'stats']),
    );
    expect(input?.properties?.evidence?.items?.properties?.type?.enum).toEqual(
      expect.arrayContaining(['anchor', 'node', 'formula', 'dataset']),
    );
  });
});
