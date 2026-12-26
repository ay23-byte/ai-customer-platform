/** Knowledge-upload helpers (kept out of the component file for the
 * react-refresh lint rule; pure functions are unit-tested).
 * Client validation mirrors api/_lib/ingest.js — the backend is authoritative. */
export const MAX_KB_FILE_BYTES = 10 * 1024 * 1024;
export const KB_FILE_EXTENSIONS = ['pdf', 'docx', 'txt', 'md', 'csv'];

export function validateKnowledgeFile(file: { name: string; size: number }): string | null {
  const ext = file.name.split('.').pop()?.toLowerCase() || '';
  if (!KB_FILE_EXTENSIONS.includes(ext)) return `Unsupported file type “.${ext || '?'}”. Supported: ${KB_FILE_EXTENSIONS.join(', ').toUpperCase()}.`;
  if (file.size === 0) return 'That file is empty.';
  if (file.size > MAX_KB_FILE_BYTES) return `File is ${(file.size / 1024 / 1024).toFixed(1)}MB — the limit is 10MB per source.`;
  return null;
}

export function fileToBase64(f: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result).split(',')[1] || '');
    r.onerror = () => reject(new Error('Could not read the selected file'));
    r.readAsDataURL(f);
  });
}
