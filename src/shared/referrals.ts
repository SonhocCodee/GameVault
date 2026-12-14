export interface ReferralEntry {
  name: string;
  status: 'pending' | 'review' | 'paid' | 'expired' | 'rejected';
  minutes: number;
  days: number;
  hasGame: boolean;
  expiresAt: string;
  createdAt: string;
}

export interface ReferralState {
  code: string;
  eligibleUntil: string;
  incoming: ReferralEntry | null;
  outgoing: ReferralEntry[];
  total: number;
  earned: number;
}

export interface ReferralReview {
  invitee: string;
  inviter: string;
  reason: string;
}
