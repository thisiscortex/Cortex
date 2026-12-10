import { FEATURE_DIAGNOSTIC_HEADER, FEATURE_TARGET_HEADER, normalizeFeatureTarget, type FeatureName, type FeatureTarget } from './features';
import { diagnosticId } from './schema';

export type FeatureReference = { incidentId: string; target: FeatureTarget };
const references = new Map<string, FeatureReference>();
const key = (feature: FeatureName, scope: string) => `${feature}:${scope}`;
export function clearFeatureReference(feature: FeatureName, scope: string): void { references.delete(key(feature, scope)); }
export function featureReference(feature: FeatureName, scope: string) { return references.get(key(feature, scope)); }

/** Caller names the owned feature scope; requests and responses remain native. */
export function featureResponseReference(response: Response): FeatureReference | null {
  const id = diagnosticId(response.headers.get(FEATURE_DIAGNOSTIC_HEADER));
  let target: FeatureTarget | null = null;
  try { target = normalizeFeatureTarget(JSON.parse(response.headers.get(FEATURE_TARGET_HEADER) || 'null')); } catch { /* Old hosts have no feature metadata. */ }
  return id && target ? { incidentId: id, target } : null;
}

export async function featureFetch(feature: FeatureName, scope: string, input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  if (feature === 'browser-use') clearFeatureReference(feature, scope);
  const response = await fetch(input, init);
  const reference = featureResponseReference(response);
  const target = reference?.target;
  if (reference && target?.feature === feature && (
    target.feature === 'app-install' ? target.appId === scope
      : target.feature === 'read-aloud' ? target.operationId === scope
        : !response.ok
  )) references.set(key(feature, scope), reference);
  while (references.size > 200) references.delete(references.keys().next().value!);
  return response;
}
