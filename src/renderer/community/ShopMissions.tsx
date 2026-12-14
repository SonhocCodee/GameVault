import React from 'react';
import { CalendarDays, Check, Gamepad2, MessageSquareText, RefreshCw, Sparkles, Target, Trophy } from 'lucide-react';
import { SHOP_REWARDS as rewards, type ShopItem, type ShopState } from '../../shared/shop.ts';

const onboardingLabels = {
  profile: 'Viết giới thiệu trong hồ sơ cộng đồng',
  library: 'Thêm game đầu tiên và đồng bộ thư viện',
  play: 'Chơi game đủ 15 phút lần đầu',
  equip: 'Trang bị avatar, khung hoặc nền hồ sơ',
  community: 'Đăng bài hoặc bình luận hợp lệ lần đầu',
};

function Task({ name, icon: Icon, value, max = 1, unit, coins }: {
  name: string; icon: typeof Gamepad2; value: number; max?: number; unit?: string; coins: number;
}) {
  const done = value >= max;
  return <div className="gv-shop-task" data-done={done}>
    {done ? <Check size={19} /> : <Icon size={19} />}
    <div>
      <strong>{name}</strong>
      {done ? <span>Đã hoàn thành</span> : unit && <>
        <progress value={value} max={max} aria-label={name} />
        <span>{value}/{max} {unit}</span>
      </>}
    </div>
    <b>+{coins} xu</b>
  </div>;
}

export function ShopMissions({ state, pending, goal, onOpenGoal }: {
  state: ShopState | null; pending: boolean; goal?: ShopItem; onOpenGoal: (item: ShopItem) => void;
}) {
  const minutes = state?.playMinutes ?? 0;
  const progress = state?.missions;
  const social = Number(!!(state?.posts || state?.comments));
  const earned = rewards.playSteps.reduce((sum, step) => sum + (minutes >= step.minutes ? step.coins : 0), social * rewards.communityCoins);
  const max = rewards.playSteps.reduce<number>((sum, step) => sum + step.coins, rewards.communityCoins);
  const balance = state?.balance ?? 0;
  return <>
    {goal && <div className="gv-shop-goal gv-shop-task">
      <Target size={22} />
      <div>
        <strong>Mục tiêu · {goal.name}</strong>
        <progress value={Math.min(balance, goal.price)} max={goal.price} aria-label={goal.name} />
        <span>{balance >= goal.price ? 'Bạn đã đủ xu!' : `Còn thiếu ${goal.price - balance} xu`} · {balance}/{goal.price} xu</span>
      </div>
      <button type="button" onClick={() => onOpenGoal(goal)}>Xem theme</button>
    </div>}
    <div className="gv-shop-quests">
      <div>
        <h3>Hôm nay · {earned}/{max} xu</h3>
        <p className="gv-muted">Xu tự cộng khi hoàn thành. Ngày mới bắt đầu lúc 00:00 giờ Việt Nam.</p>
        {pending && <p className="gv-muted" role="status"><RefreshCw size={15} /> Giờ chơi đang chờ đồng bộ</p>}
        {rewards.playSteps.map(({ minutes: target, coins }) =>
          <Task key={target} name={`Chơi game ${target} phút`} icon={Gamepad2} value={minutes} max={target} unit="phút" coins={coins} />)}
        <Task name="Đăng bài hoặc bình luận hợp lệ" icon={MessageSquareText} value={social} coins={rewards.communityCoins} />
        <h3>Tuần này</h3>
        <p className="gv-muted">Chơi ít nhất 15 phút mỗi ngày, không cần liên tiếp. Tính lại vào thứ Hai.</p>
        {rewards.weeklySteps.map(({ days, coins }) =>
          <Task key={days} name={`Chơi game trong ${days} ngày`} icon={CalendarDays} value={progress?.weeklyDays ?? 0} max={days} unit="ngày" coins={coins} />)}
      </div>
      <div>
        <h3>Làm quen với GameVault</h3>
        <p className="gv-muted">Mỗi nhiệm vụ và thành tựu chỉ thưởng một lần.</p>
        {Object.entries(rewards.onboarding).map(([key, coins]) =>
          <Task key={key} name={onboardingLabels[key as keyof typeof onboardingLabels]} icon={Sparkles}
            value={Number(!!progress?.onboarding.includes(key))} coins={coins} />)}
        <h3>Thành tựu</h3>
        {rewards.hourSteps.map(({ hours, coins }) =>
          <Task key={`h${hours}`} name={`Tích lũy ${hours} giờ chơi`} icon={Trophy}
            value={Math.floor((progress?.totalMinutes ?? 0) / 6) / 10} max={hours} unit="giờ" coins={coins} />)}
        {rewards.daySteps.map(({ days, coins }) =>
          <Task key={`d${days}`} name={`Chơi ít nhất 15 phút trong ${days} ngày`} icon={Trophy} value={progress?.activeDays ?? 0} max={days} unit="ngày" coins={coins} />)}
      </div>
    </div>
  </>;
}
