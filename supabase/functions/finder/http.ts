// Reading web responses safely inside an Edge Function (256 MB memory, 2 s CPU).
/**
 * Reads a response body up to `max` bytes and stops downloading there (a huge page or feed would
 * otherwise fill the function's 256 MB and use up its 2 s of CPU). `cut` says whether it was cut short.
 */
export async function readCapped(res: Response, max: number): Promise<{ text: string; cut: boolean }> {
  const reader = res.body?.getReader();
  if (!reader) return { text: "", cut: false };
  const dec = new TextDecoder();
  let text = "";
  let bytes = 0;
  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    bytes += value.length;
    text += dec.decode(value, { stream: true });
    if (bytes >= max) {
      try { await reader.cancel(); } catch { /* already closed */ }
      return { text: text.slice(0, max), cut: true };
    }
  }
  return { text: text + dec.decode(), cut: false };
}
