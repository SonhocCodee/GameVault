import React, { useEffect, useRef, useState } from 'react';
import { Check, Copy, Link2, UserRoundPlus } from 'lucide-react';
import type { CommunityAdapter } from '../../shared/community.ts';
import type { ReferralEntry, ReferralState } from '../../shared/referrals.ts';
import { communityError } from './client.ts';

const endpoint = '/shop/referrals';
export const inviteKey = 'gamevault-invite';
export function storedInvite() {
  try { return localStorage.getItem(inviteKey) ?? ''; } catch { return ''; }
}

const statusNames = {
  pending: 'Đang thực hiện', review: 'Chờ kiểm tra', expired: 'Đã hết hạn',
  rejected: 'Không hợp lệ', paid: 'Đã nhận thưởng',
};
const date = (value: string) => new Date(value).toLocaleString('vi-VN', {
  timeZone: 'Asia/Ho_Chi_Minh', dateStyle: 'short', timeStyle: 'short',
});

function ReferralRow({ entry, incoming = false }: { entry: ReferralEntry; incoming?: boolean }) {
  return <div className="gv-shop-task" data-done={entry.status === 'paid'}>
    {entry.status === 'paid' ? <Check size={18} /> : <UserRoundPlus size={18} />}
    <div>
      <strong>{incoming && 'Người mời · '}{entry.name}</strong>
      <span>{statusNames[entry.status]} · {date(entry.createdAt)}</span>
      {entry.status === 'pending' && <>
        <span>{entry.hasGame ? 'Đã thêm game' : 'Chưa thêm game'} · {Math.min(60, entry.minutes)}/60 phút · {Math.min(2, entry.days)}/2 ngày</span>
        <span>Hạn hoàn thành · {date(entry.expiresAt)} (giờ Việt Nam)</span>
      </>}
    </div>
    {entry.status === 'paid' && <b>+{incoming ? 200 : 400} xu</b>}
  </div>;
}

export function ShopReferrals({ api, desktop, invite, refresh, onDismiss, onAccepted }: {
  api: CommunityAdapter; desktop: boolean; invite: string; refresh: number; onDismiss: () => void; onAccepted: () => void;
}) {
  const [data, setData] = useState<ReferralState | null>(null);
  const [code, setCode] = useState(invite);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const submitting = useRef(false);
  const canAccept = !!data && !data.incoming && Date.parse(data.eligibleUntil) > Date.now();

  useEffect(() => {
    let active = true;
    if (submitting.current) return;
    setBusy(true);
    setError('');
    void api.request<ReferralState>(endpoint)
      .then(next => { if (active) setData(next); })
      .catch(e => { if (active) setError(communityError(e)); })
      .finally(() => { if (active) setBusy(false); });
    return () => { active = false; };
  }, [api, refresh]);

  useEffect(() => {
    if (invite) setCode(invite);
  }, [invite]);
  useEffect(() => {
    if (invite && data && !canAccept) onDismiss();
  }, [invite, data, canAccept, onDismiss]);

  async function copy(value: string, label: string) {
    setError('');
    try {
      await navigator.clipboard.writeText(value);
      setNotice(`Đã sao chép ${label}.`);
    } catch {
      setNotice('');
      setError(`Hãy sao chép thủ công · ${value}`);
    }
  }

  async function accept(event: React.FormEvent) {
    event.preventDefault();
    if (busy || submitting.current || !canAccept) return;
    const normalized = code.trim().toUpperCase();
    if (!/^GV-[A-Z0-9]{8}$/.test(normalized)) return setError('Mã gồm GV- và 8 chữ cái hoặc chữ số.');
    if (normalized === data?.code) return setError('Bạn không thể dùng mã của chính mình.');
    submitting.current = true;
    setBusy(true);
    setNotice('');
    setError('');
    try {
      const next = await api.request<ReferralState>(endpoint, 'POST', { code: normalized });
      setData(next);
      setNotice('Đã ghi nhận lời mời. Theo dõi tiến độ nhận xu bên dưới.');
      onDismiss();
      onAccepted();
    } catch (e) {
      const message = String((e as Error)?.message ?? '');
      const detail = message.match(/(?:Mã giới thiệu|Mã không hợp lệ|Hãy nhập mã|Bạn |Tài khoản |Lời mời )[^\n]{1,180}$/u);
      setError(detail?.[0] ?? communityError(e));
    } finally {
      submitting.current = false;
      setBusy(false);
    }
  }

  return <>
    {busy && <p role="status" className="gv-muted">Đang cập nhật lời mời…</p>}
    {error && <p role="alert" className="gv-error">{error}</p>}
    {notice && <p role="status" className="gv-shop-feedback"><Check size={16} />{notice}</p>}
    {data && <div className="gv-shop-quests gv-shop-referrals">
      <div>
        <section className="gv-invite-share">
          <h3>Mời bạn, nhận theme</h3>
          <div className="gv-invite-rewards">
            <span>Bạn nhận<strong>400 xu</strong></span>
            <span>Bạn mới nhận<strong>200 xu</strong></span>
          </div>
          <div className="gv-invite-actions">
            <code>{data.code}</code>
            <button type="button" onClick={() => void copy(data.code, 'mã mời')}><Copy size={15} /> Sao chép mã</button>
            <button className="gv-primary" type="button" onClick={() => void copy(`https://gametracking.id.vn/invite/${data.code}`, 'link mời')}><Link2 size={16} /> Sao chép link mời</button>
          </div>
        </section>
        <h3>Nhận xu như thế nào?</h3>
        <ol className="gv-invite-steps">
          <li>Bạn mới đăng nhập Google, xác nhận link hoặc nhập mã trong 7 ngày đầu.</li>
          <li>Trong 14 ngày sau khi nhận lời mời, thêm ít nhất một game và chơi tổng cộng 60 phút trong ít nhất 2 ngày khác nhau.</li>
          <li>Đồng bộ thư viện và giờ chơi để cả hai tự nhận xu. Một số lượt mời cần được kiểm tra thêm.</li>
        </ol>
      </div>
      <div>
        <h3>{data.incoming ? 'Lời mời đã nhận' : 'Bạn có mã giới thiệu?'}</h3>
        {data.incoming ? <ReferralRow entry={data.incoming} incoming /> : canAccept ?
          !desktop ? <p className="gv-muted">Nhập mã trong cửa hàng trên ứng dụng GameVault cho máy tính trước {date(data.eligibleUntil)} (giờ Việt Nam).</p> :
          <form onSubmit={accept}>
            <p className="gv-muted">Chỉ xác nhận một lần, không thể đổi mã. Hạn nhập đến {date(data.eligibleUntil)} (giờ Việt Nam).</p>
            <div className="gv-invite-actions">
              <input aria-label="Mã giới thiệu" placeholder="GV-XXXXXXXX" value={code} maxLength={11}
                autoComplete="off" disabled={busy} onChange={e => setCode(e.target.value.toUpperCase())} />
              <button className="gv-primary" disabled={busy || !code.trim()} type="submit">Xác nhận mã</button>
              {invite && <button type="button" disabled={busy} onClick={() => { setCode(''); onDismiss(); }}>Bỏ qua</button>}
            </div>
          </form> : <p className="gv-muted">Đã hết thời gian nhập mã. Bạn vẫn có thể mời bạn bè.</p>}
        <h3>Lịch sử mời bạn</h3>
        <p className="gv-muted">{data.total} lượt mời · {data.earned / 400} thành công · {data.earned.toLocaleString('vi-VN')} xu đã nhận</p>
        {!data.outgoing.length && <p className="gv-muted">Tiến độ sẽ xuất hiện khi bạn bè xác nhận mã của bạn.</p>}
        {data.outgoing.map((entry, index) => <ReferralRow key={index} entry={entry} />)}
      </div>
    </div>}
  </>;
}
