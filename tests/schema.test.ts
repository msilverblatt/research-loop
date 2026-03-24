import { describe, it, expect } from 'vitest';
import { z } from 'zod';
import { mergeProposeSchema, mergeRunSchema, mergeConcludeSchema } from '../src/schema.js';

describe('mergeProposeSchema', () => {
  it('returns plugin-only schema when no domain schema provided', () => {
    const schema = mergeProposeSchema();
    const parsed = schema.parse({ hypothesis: 'test hypothesis' });
    expect(parsed.hypothesis).toBe('test hypothesis');
  });

  it('merges domain fields with plugin fields', () => {
    const domainSchema = z.object({
      phase: z.enum(['eda', 'tuning']).optional(),
      parent_id: z.string().optional(),
    });
    const schema = mergeProposeSchema(domainSchema);
    const parsed = schema.parse({
      hypothesis: 'test',
      phase: 'eda',
    });
    expect(parsed.hypothesis).toBe('test');
    expect(parsed.phase).toBe('eda');
  });

  it('rejects missing hypothesis', () => {
    const schema = mergeProposeSchema();
    expect(() => schema.parse({})).toThrow();
  });

  it('accepts optional parent field', () => {
    const schema = mergeProposeSchema();
    const parsed = schema.parse({ hypothesis: 'test', parent: 'exp-1' });
    expect(parsed.parent).toBe('exp-1');
  });

  it('parent field is optional', () => {
    const schema = mergeProposeSchema();
    const parsed = schema.parse({ hypothesis: 'test' });
    expect(parsed.parent).toBeUndefined();
  });

  it('throws on collision with plugin-owned field', () => {
    const domainSchema = z.object({
      hypothesis: z.string(),
    });
    expect(() => mergeProposeSchema(domainSchema)).toThrow(/hypothesis/);
  });

  it('throws on collision with parent field', () => {
    const domainSchema = z.object({
      parent: z.string(),
    });
    expect(() => mergeProposeSchema(domainSchema)).toThrow(/parent/);
  });
});

describe('mergeRunSchema', () => {
  it('returns empty object schema when no domain schema provided', () => {
    const schema = mergeRunSchema();
    const parsed = schema.parse({});
    expect(parsed).toEqual({});
  });

  it('uses domain schema directly', () => {
    const domainSchema = z.object({
      overlay: z.record(z.any()),
    });
    const schema = mergeRunSchema(domainSchema);
    const parsed = schema.parse({ overlay: { foo: 1 } });
    expect(parsed.overlay).toEqual({ foo: 1 });
  });
});

describe('mergeConcludeSchema', () => {
  it('returns plugin-only schema when no domain schema provided', () => {
    const schema = mergeConcludeSchema();
    const parsed = schema.parse({
      conclusion: 'it worked',
      verdict: 'improved',
    });
    expect(parsed.conclusion).toBe('it worked');
    expect(parsed.verdict).toBe('improved');
  });

  it('merges domain fields', () => {
    const domainSchema = z.object({
      next_steps: z.array(z.string()).optional(),
    });
    const schema = mergeConcludeSchema(domainSchema);
    const parsed = schema.parse({
      conclusion: 'it worked',
      verdict: 'improved',
      next_steps: ['try more'],
    });
    expect(parsed.next_steps).toEqual(['try more']);
  });

  it('rejects invalid verdict', () => {
    const schema = mergeConcludeSchema();
    expect(() =>
      schema.parse({ conclusion: 'x', verdict: 'maybe' })
    ).toThrow();
  });

  it('throws on collision with conclusion field', () => {
    const domainSchema = z.object({
      conclusion: z.string(),
    });
    expect(() => mergeConcludeSchema(domainSchema)).toThrow(/conclusion/);
  });

  it('throws on collision with verdict field', () => {
    const domainSchema = z.object({
      verdict: z.string(),
    });
    expect(() => mergeConcludeSchema(domainSchema)).toThrow(/verdict/);
  });
});
