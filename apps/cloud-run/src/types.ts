export type AnnotationContext = {
  selector?: string;
  elementPath?: string;
  cssClasses?: string;
  nearbyText?: string;
  accessibility?: string;
  computedStyles?: string;
  reactComponents?: string;
  sourceFile?: string;
  sourceConfidence?: "fiber" | "grep" | "none";
};

export type PlanRequest = {
  taskId?: string;
  userId?: string;
  complaint: string;
  annotation?: AnnotationContext;
};

export type PlanResponse = {
  plan: string;
  model: string;
  taskId: string;
};

export type Planner = (request: PlanRequest, signal?: AbortSignal) => Promise<PlanResponse>;
