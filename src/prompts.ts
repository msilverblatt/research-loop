interface PromptMessage {
  role: 'user' | 'assistant';
  content: string;
}

interface PromptDef {
  name: string;
  description: string;
  arguments: { name: string; description?: string; required?: boolean }[];
  handler: (args: Record<string, string>) => PromptMessage | PromptMessage[];
}

const DEFAULT_PROMPTS: PromptDef[] = [
  {
    name: 'experiment://how-to-hypothesize',
    description: 'Guidance on writing a good experiment hypothesis.',
    arguments: [],
    handler: () => ({
      role: 'user' as const,
      content: [
        'Write a clear hypothesis before running the experiment.',
        'A good hypothesis states:',
        '1. What you expect to happen (the predicted outcome)',
        '2. Why you expect it (the reasoning or mechanism)',
        '3. How you will know (the metric or observable that confirms/denies it)',
        '',
        'Example: "Increasing the learning rate from 0.01 to 0.04 will reduce val_bpb by ~0.005 ',
        'because the current rate undershoots the loss basin based on the gradient magnitude trend."',
      ].join('\n'),
    }),
  },
  {
    name: 'experiment://how-to-conclude',
    description: 'Guidance on writing a useful experiment conclusion.',
    arguments: [],
    handler: () => ({
      role: 'user' as const,
      content: [
        'Write a conclusion that captures what you learned, not just what happened.',
        '',
        'Include:',
        '1. A verdict: improved (measurably better), degraded (made things worse), inconclusive (ambiguous results), or mixed (some dimensions improved, others degraded)',
        '2. What the numbers showed (reference the comparison resource if available)',
        '3. What you learned that was not obvious before the experiment',
        '4. What you would try next based on this result',
        '',
        'A failed experiment with a good conclusion is more valuable than a successful experiment ',
        'with no analysis. The verdict captures the outcome; the conclusion captures the insight.',
      ].join('\n'),
    }),
  },
];

export function buildPluginPrompts(overrides?: PromptDef[]): PromptDef[] {
  if (overrides !== undefined) return overrides;
  return DEFAULT_PROMPTS;
}
