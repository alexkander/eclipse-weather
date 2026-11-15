import { HttpError } from '../api/http';
import { importAsNewSession, parseImportText, type NewSessionResult } from '../io/import';

export interface SeedSession {
  id: string;
  file: string;
}

export async function loadSeedSession(seed: SeedSession): Promise<NewSessionResult> {
  const url = new URL(seed.file, document.baseURI);
  const response = await fetch(url);
  if (!response.ok) throw new HttpError(response.status, await response.text(), url.href);
  const parsed = parseImportText(await response.text(), seed.file);
  return importAsNewSession(parsed, false);
}
