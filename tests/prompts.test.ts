import { describe, it, expect } from 'vitest';
import { buildPluginPrompts } from '../src/prompts.js';

describe('buildPluginPrompts', () => {
  it('returns two default prompts', () => {
    const prompts = buildPluginPrompts();
    expect(prompts).toHaveLength(2);
  });

  it('includes how-to-hypothesize prompt', () => {
    const prompts = buildPluginPrompts();
    const hyp = prompts.find((p) => p.name === 'experiment://how-to-hypothesize');
    expect(hyp).toBeDefined();
    expect(hyp!.description).toContain('hypothesis');
  });

  it('includes how-to-conclude prompt', () => {
    const prompts = buildPluginPrompts();
    const conc = prompts.find((p) => p.name === 'experiment://how-to-conclude');
    expect(conc).toBeDefined();
    expect(conc!.description).toContain('conclusion');
  });

  it('hypothesis prompt handler returns user message', () => {
    const prompts = buildPluginPrompts();
    const hyp = prompts.find((p) => p.name === 'experiment://how-to-hypothesize')!;
    const messages = hyp.handler({});
    const result = Array.isArray(messages) ? messages : [messages];
    expect(result[0].role).toBe('user');
    expect(result[0].content).toContain('hypothesis');
  });

  it('conclude prompt handler returns user message', () => {
    const prompts = buildPluginPrompts();
    const conc = prompts.find((p) => p.name === 'experiment://how-to-conclude')!;
    const messages = conc.handler({});
    const result = Array.isArray(messages) ? messages : [messages];
    expect(result[0].role).toBe('user');
    expect(result[0].content).toContain('verdict');
  });

  it('returns empty array when overridden with empty', () => {
    const prompts = buildPluginPrompts([]);
    expect(prompts).toHaveLength(0);
  });
});
