/**
 * Main-process re-export of the shared error parser.
 * The implementation lives in `shared/errorParser.ts` so the renderer
 * (Monaco markers / web preview) and unit tests use the exact same code.
 */
export * from '../shared/errorParser';
