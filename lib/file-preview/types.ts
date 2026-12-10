/**
 * What core knows about an app that can display documents.
 *
 * Deliberately not the manifest surface: the renderer receives this, and it has
 * no business knowing the app's service id or its private `openPath`. The one
 * thing a chip needs is "some installed app claims `.docx`".
 */
export interface FilePreviewHandler {
  appId: string;
  /** The app's own name for the window, e.g. "Office Preview". */
  title: string;
  /** Lowercase, dot-prefixed. */
  extensions: string[];
}
