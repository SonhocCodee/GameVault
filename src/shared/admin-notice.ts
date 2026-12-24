export interface AdminNotice {
  id: string;
  title: string;
  body: string;
  publishedAt: number;
  expiresAt: number | null;
}

export type NoticeResponse = { notice: AdminNotice | null };
export const noticeDays = [1, 3, 7, 14, 30, 0];
export const titleLimit = 120;
export const bodyLimit = 3000;

export function parseNoticeDraft(input: Record<string, unknown>) {
  const title = typeof input.title === 'string' ? input.title.trim() : '';
  const body = typeof input.body === 'string' ? input.body.trim() : '';
  const days = input.days;
  if (!title || !body || title.length > titleLimit || body.length > bodyLimit ||
      typeof days !== 'number' || !noticeDays.includes(days)) return null;
  return { title, body, days };
}
