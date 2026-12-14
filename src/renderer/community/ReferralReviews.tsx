import React, { useState } from 'react';
import type { CommunityAdapter } from '../../shared/community.ts';
import type { ReferralReview } from '../../shared/referrals.ts';
import { communityError } from './client.ts';

export function ReferralReviews({ api }: { api: CommunityAdapter }) {
  const [rows, setRows] = useState<ReferralReview[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  async function refresh(invitee?: string, approve?: boolean) {
    setError('');
    setBusy(true);
    try {
      if (invitee) await api.request('/shop/admin/referrals', 'POST', { invitee, approve });
      setRows(await api.request<ReferralReview[]>('/shop/admin/referrals'));
    } catch (e) {
      setError(communityError(e));
    } finally {
      setBusy(false);
    }
  }
  return <section className="gv-card gv-stack-sm">
    <div className="gv-actions">
      <strong>Lời mời cần kiểm tra</strong>
      <button type="button" disabled={busy} onClick={() => void refresh()}>{rows ? 'Làm mới' : 'Xem danh sách'}</button>
    </div>
    {error && <span role="alert">{error}</span>}
    {rows?.length === 0 && <span>Không có lời mời chờ duyệt.</span>}
    {rows?.map(row => <div key={row.invitee} className="gv-stack-sm">
      <span>{row.inviter} → {row.invitee} · {row.reason}</span>
      <div className="gv-actions">
        <button type="button" disabled={busy} onClick={() => void refresh(row.invitee, true)}>Duyệt và cộng 400 / 200 xu</button>
        <button type="button" disabled={busy} onClick={() => void refresh(row.invitee, false)}>Từ chối</button>
      </div>
    </div>)}
  </section>;
}
