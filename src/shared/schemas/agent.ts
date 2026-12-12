import { z } from 'zod';

export const intentTypeSchema = z.enum(['research','action','hybrid','page_read','general','clarification_required','unsupported']);
export const intentClassificationSchema = z.object({
  type: intentTypeSchema,
  originalRequest: z.string().min(1).max(8000),
  objectives: z.array(z.string().min(1).max(300)).max(12).default([]),
  requiresBrowser: z.boolean(),
  requiresPageInteraction: z.boolean(),
  requiresExternalResearch: z.boolean(),
  requiresUserInput: z.boolean(),
  explanation: z.string().min(1).max(1000),
  confidence: z.number().min(0).max(1),
});

export const planStepSchema = z.object({
  id: z.string().min(1),
  description: z.string().min(1).max(500),
  objective: z.string().min(1).max(300),
  kind: z.enum(['inspect','navigate','extract','verify','synthesize','act','ask_user','research']).optional(),
  requiredTools: z.array(z.string().min(1)).max(10).default([]),
  expectedResult: z.string().min(1).max(400),
  verificationCriteria: z.array(z.string().min(1).max(300)).max(8).default([]),
  dependencies: z.array(z.string()).max(10).default([]),
  status: z.enum(['pending','running','completed','failed','skipped','blocked']).default('pending'),
});

export const executionPlanSchema = z.object({
  taskId: z.string().min(1),
  intent: intentClassificationSchema,
  goal: z.string().min(1).max(500),
  successCriteria: z.array(z.string().min(1).max(300)).max(12),
  assumptions: z.array(z.string().min(1).max(300)).max(12).default([]),
  steps: z.array(planStepSchema).min(1).max(24),
  alternativeStrategies: z.array(z.object({ id: z.string(), name: z.string(), description: z.string(), whenToUse: z.string().optional() })).max(8).default([]),
  requiredCapabilities: z.array(z.string().min(1)).max(30).default([]),
  risks: z.array(z.string().min(1).max(300)).max(12).default([]),
  estimatedComplexity: z.enum(['low','medium','high']).default('medium'),
});

export const findingSchema = z.object({
  id: z.string().min(1),
  objectiveId: z.string().min(1),
  value: z.unknown(),
  status: z.enum(['verified','unverified','contradictory','rejected']),
  source: z.object({ url: z.string().min(1), pageTitle: z.string().default(''), evidenceText: z.string().max(4000).default(''), observedAt: z.number().int().nonnegative() }),
  confidence: z.number().min(0).max(1),
  verificationNotes: z.array(z.string().max(500)).max(10).default([]),
});

export const decisionSchema = z.object({
  decision: z.enum(['CONTINUE','OBSERVE','NAVIGATE','EXTRACT','REINSPECT','REPLAN','BACKTRACK','TRY_ALTERNATIVE','VERIFY','SAVE_FINDING','ASK_USER','COMPLETE','REJECT']),
  reason: z.string().min(1).max(800),
  observation: z.string().max(1200).default(''),
  nextAction: z.string().max(500).default(''),
  objectiveId: z.string().max(120).optional(),
  tool: z.string().max(80).optional(),
  args: z.record(z.string(), z.any()).optional(),
  expectedOutcome: z.string().max(500).optional(),
  evidenceNeeded: z.string().max(500).optional(),
  confidence: z.number().min(0).max(1).optional(),
});

export type IntentClassificationParsed = z.infer<typeof intentClassificationSchema>;
export type ExecutionPlanParsed = z.infer<typeof executionPlanSchema>;
export type FindingParsed = z.infer<typeof findingSchema>;
export type AgentDecisionParsed = z.infer<typeof decisionSchema>;


export const actionDecisionSchema = z.object({
  action: z.enum(['tool','ask_user','complete','reject','replan']),
  tool: z.string().min(1).max(80).optional(),
  args: z.record(z.string(), z.any()).optional(),
  reason: z.string().min(1).max(800),
  expectedOutcome: z.string().max(500).optional(),
  userQuestion: z.string().max(800).optional(),
  finalSummary: z.string().max(8000).optional(),
  status: z.enum(['completed','failed','unsupported']).optional(),
  confidence: z.number().min(0).max(1).optional(),
}).superRefine((v, ctx) => {
  if (v.action === 'tool' && !v.tool) ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'tool required' });
  if (v.action === 'ask_user' && !v.userQuestion) ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'userQuestion required' });
  if ((v.action === 'complete' || v.action === 'reject') && !v.finalSummary) ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'finalSummary required' });
});

export type ActionDecisionParsed = z.infer<typeof actionDecisionSchema>;
