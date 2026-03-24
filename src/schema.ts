import { z } from 'zod';
import { PLUGIN_OWNED_FIELDS, VERDICTS } from './types.js';

function checkCollisions(domainSchema: z.ZodObject<any>): void {
  const domainKeys = Object.keys(domainSchema.shape);
  for (const field of PLUGIN_OWNED_FIELDS) {
    if (domainKeys.includes(field)) {
      throw new Error(
        `Domain schema defines "${field}" which collides with a plugin-owned field. ` +
        `Plugin-owned fields (${PLUGIN_OWNED_FIELDS.join(', ')}) cannot be overridden.`
      );
    }
  }
}

export function mergeProposeSchema(
  domainSchema?: z.ZodObject<any>,
): z.ZodObject<any> {
  const pluginFields = z.object({
    hypothesis: z.string().min(1, 'Hypothesis is required'),
    description: z.string().optional(),
    parent: z.string().optional(),
  });

  if (!domainSchema) return pluginFields;

  checkCollisions(domainSchema);
  return pluginFields.merge(domainSchema);
}

export function mergeRunSchema(
  domainSchema?: z.ZodObject<any>,
): z.ZodObject<any> {
  if (!domainSchema) return z.object({});
  return domainSchema;
}

export function mergeConcludeSchema(
  domainSchema?: z.ZodObject<any>,
): z.ZodObject<any> {
  const pluginFields = z.object({
    conclusion: z.string().min(1, 'Conclusion is required'),
    verdict: z.enum(VERDICTS),
  });

  if (!domainSchema) return pluginFields;

  checkCollisions(domainSchema);
  return pluginFields.merge(domainSchema);
}
