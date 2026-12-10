import { featureResponseReference, type FeatureReference } from './feature-client';

export class BrowserDiagnosticError extends Error {
  constructor(message: string, readonly reference: FeatureReference | null) { super(message); }
}

/** Bind evidence to this response, even if a concurrent request finishes later. */
export function browserResponseError(response: Response, message: string): BrowserDiagnosticError {
  const reference = featureResponseReference(response);
  return new BrowserDiagnosticError(message, reference?.target.feature === 'browser-use' ? reference : null);
}
