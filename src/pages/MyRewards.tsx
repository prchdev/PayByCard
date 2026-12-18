import { useState, useEffect, useCallback } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Gift,
  Loader2,
  RefreshCw,
  AlertCircle,
  CheckCircle,
  Clock,
  IndianRupee,
  PartyPopper,
  Users,
  Repeat,
  BadgeCheck,
  CreditCard,
  PackageCheck,
} from 'lucide-react';
import { useDashboardContext } from '../hooks/useDashboardContext';

interface RewardRow {
  id: string;
  amount: number;
  purpose: string;
  type: string;
  receivedOn: string;
  expiryDate?: string;
  usedOn?: string | null;
  state?: 'expired' | 'used';
}

interface RedemptionRow {
  id: string;
  amount: number;
  delivered: boolean;
  giftCardDetails: string | null;
  deliveredAt?: string | null;
  receivedOn: string;
  redeemedAt: string;
}

interface RewardsData {
  totals: {
    activeCount: number;
    activeTotal: number;
    claimedCount: number;
    claimedTotal: number;
  };
  redeem: {
    enabled: boolean;
    minRedeemAmount: number;
    canRedeem: boolean;
  };
  rewards: {
    active: RewardRow[];
    claimed: RewardRow[];
    redemption: RedemptionRow[];
  };
}

// Redemption amounts must be whole multiples of 100 (server enforces too).
const REDEEM_STEP = 100;

function fmt(amount: number) {
  return amount.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

function fmtDate(iso: string | null | undefined) {
  if (!iso) return '—';
  return new Date(iso).toLocaleString('en-IN', {
    day: '2-digit', month: 'short', year: 'numeric',
    hour: '2-digit', minute: '2-digit', hour12: true,
  });
}

function TypeBadge({ type }: { type: string }) {
  const cfg = type === 'welcome'
    ? { icon: PartyPopper, label: 'Welcome', cls: 'text-pink-700 bg-pink-50 border-pink-200' }
    : { icon: Users, label: 'Referral', cls: 'text-blue-700 bg-blue-50 border-blue-200' };
  const Icon = cfg.icon;
  return (
    <span className={`inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-xs font-semibold border ${cfg.cls}`}>
      <Icon className="w-3 h-3" />{cfg.label}
    </span>
  );
}

export default function MyRewards() {
  const navigate = useNavigate();
  const { userId } = useDashboardContext();

  const [data, setData] = useState<RewardsData | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [tab, setTab] = useState<'active' | 'claimed' | 'redemption'>('active');
  const [redeeming, setRedeeming] = useState(false);
  const [redeemMessage, setRedeemMessage] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  // Redeem amount modal
  const [showRedeemModal, setShowRedeemModal] = useState(false);
  const [redeemAmount, setRedeemAmount] = useState('');

  useEffect(() => {
    if (!userId) navigate('/login', { replace: true });
  }, [userId, navigate]);

  const fetchRewards = useCallback(async () => {
    if (!userId) return;
    try {
      const res = await fetch(`${import.meta.env.VITE_SUPABASE_URL}/functions/v1/get-my-rewards`, {
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${import.meta.env.VITE_SUPABASE_ANON_KEY}`,
          'Content-Type': 'application/json',
          'x-pbc-session': sessionStorage.getItem('pbc_session') || localStorage.getItem('pbc_session') || '',
        },
        body: JSON.stringify({ userId }),
      });
      const json = await res.json();
      if (res.ok) {
        setData(json);
        setError(null);
      } else {
        setError(json.error || 'Could not load your rewards. Please try again.');
      }
    } catch {
      setError('Could not reach the server. Please check your connection and try again.');
    } finally {
      setLoading(false);
    }
  }, [userId]);

  useEffect(() => {
    fetchRewards();
  }, [fetchRewards]);

  const openRedeemModal = () => {
    setRedeemAmount('');
    setRedeemMessage(null);
    setShowRedeemModal(true);
  };

  const submitRedeem = async () => {
    if (redeeming) return;
    const value = Math.floor(Number(redeemAmount));
    if (!Number.isFinite(value) || value <= 0 || value % REDEEM_STEP !== 0) {
      setRedeemMessage({ type: 'error', text: 'Please enter a whole amount in multiples of 100 (e.g. 1,000 / 1,100 / 2,000 / 5,000).' });
      return;
    }
    if (data && value > data.totals.activeTotal) {
      setRedeemMessage({ type: 'error', text: `The amount cannot exceed your active balance of ₹${fmt(data.totals.activeTotal)}.` });
      return;
    }
    if (data && value < data.redeem.minRedeemAmount) {
      setRedeemMessage({ type: 'error', text: `You need at least ₹${fmt(data.redeem.minRedeemAmount)} to redeem.` });
      return;
    }

    setRedeeming(true);
    setRedeemMessage(null);
    try {
      const res = await fetch(`${import.meta.env.VITE_SUPABASE_URL}/functions/v1/redeem-rewards`, {
        method: 'POST',
        headers: {
          'Authorization': `Bearer ${import.meta.env.VITE_SUPABASE_ANON_KEY}`,
          'Content-Type': 'application/json',
          'x-pbc-session': sessionStorage.getItem('pbc_session') || localStorage.getItem('pbc_session') || '',
        },
        body: JSON.stringify({ userId, amount: value }),
      });
      const json = await res.json();
      if (res.ok && json.success) {
        setRedeemMessage({
          type: 'success',
          text: `Successfully redeemed ₹${fmt(json.redeemedTotal)}. Your gift card details will appear in the Redemption tab once delivered.`,
        });
        setShowRedeemModal(false);
        await fetchRewards();
        setTab('redemption');
      } else {
        setRedeemMessage({ type: 'error', text: json.error || 'Could not redeem rewards. Please try again.' });
      }
    } catch {
      setRedeemMessage({ type: 'error', text: 'Could not reach the server. Please try again.' });
    } finally {
      setRedeeming(false);
    }
  };

  if (!userId) return null;

  const totals = data?.totals;
  const rows: RewardRow[] =
    tab === 'active' ? data?.rewards.active ?? [] :
    tab === 'claimed' ? data?.rewards.claimed ?? [] :
    [];
  const redemptionRows = data?.rewards.redemption ?? [];

  const redeemDisabled = !data?.redeem.enabled || !data?.redeem.canRedeem;
  const remainingToRedeem = data ? Math.max(0, data.redeem.minRedeemAmount - (totals?.activeTotal ?? 0)) : 0;

  const entered = Math.floor(Number(redeemAmount));
  const amountValid = Number.isFinite(entered) && entered > 0 && entered % REDEEM_STEP === 0
    && data && entered <= data.totals.activeTotal && entered >= data.redeem.minRedeemAmount;

  return (
    <main className="flex-1 px-4 sm:px-6 lg:px-8 py-8 min-w-0">
      {/* Header */}
      <div className="mb-6">
        <h1 className="text-2xl font-bold text-gray-900">My Rewards</h1>
        <p className="text-sm text-gray-500 mt-1">View your rewards and redeem them once you have enough.</p>
      </div>

      {error && (
        <div className="mb-6 bg-red-50 border-2 border-red-300 rounded-xl p-4 flex items-start gap-3">
          <AlertCircle className="w-5 h-5 text-red-600 flex-shrink-0 mt-0.5" />
          <p className="text-sm font-medium text-red-900">{error}</p>
        </div>
      )}

      {loading ? (
        <div className="flex items-center justify-center min-h-[300px]">
          <Loader2 className="w-8 h-8 text-[#8c76f0] animate-spin" />
        </div>
      ) : (
        <>
          {/* Summary + Redeem */}
          <div className="bg-white rounded-2xl border-2 border-gray-300 p-6 mb-6">
            <div className="flex flex-col md:flex-row md:items-center gap-6">
              <div className="flex-1 flex items-center gap-4">
                <div className="w-14 h-14 bg-gradient-to-r from-purple-50 to-violet-50 rounded-2xl flex items-center justify-center flex-shrink-0">
                  <Gift className="w-7 h-7 text-[#8c76f0]" />
                </div>
                <div>
                  <p className="text-xs text-gray-500 font-semibold uppercase tracking-wide">Total Active Rewards</p>
                  <p className="text-3xl font-bold text-gray-900 mt-0.5">₹{fmt(totals?.activeTotal ?? 0)}</p>
                  <p className="text-xs text-gray-500">{totals?.activeCount ?? 0} active reward{(totals?.activeCount ?? 0) !== 1 ? 's' : ''}</p>
                </div>
              </div>
              <div className="flex flex-col items-stretch md:items-end gap-2">
                <button
                  onClick={openRedeemModal}
                  disabled={redeemDisabled}
                  title={
                    !data?.redeem.enabled
                      ? 'Redemption is currently disabled'
                      : !data?.redeem.canRedeem
                      ? `You need ₹${fmt(data.redeem.minRedeemAmount)} in active rewards to redeem`
                      : 'Redeem a chosen amount from your active rewards'
                  }
                  className="flex items-center justify-center gap-2 px-8 py-3 bg-gradient-to-r from-[#8c76f0] to-[#7c63e0] text-white rounded-xl font-semibold text-sm hover:opacity-90 transition-opacity disabled:opacity-40 disabled:cursor-not-allowed"
                >
                  {redeeming ? <Loader2 className="w-4 h-4 animate-spin" /> : <IndianRupee className="w-4 h-4" />}
                  Redeem
                </button>
                {!data?.redeem.enabled ? (
                  <p className="text-xs text-gray-500 md:text-right">Redemption is currently disabled.</p>
                ) : !data?.redeem.canRedeem ? (
                  <p className="text-xs text-gray-500 md:text-right">
                    Redeem from ₹{fmt(data.redeem.minRedeemAmount)}
                    {remainingToRedeem > 0 ? ` — ₹${fmt(remainingToRedeem)} more needed` : ''}
                  </p>
                ) : (
                  <p className="text-xs text-green-600 font-medium md:text-right flex items-center gap-1 md:justify-end">
                    <BadgeCheck className="w-3.5 h-3.5" />Eligible to redeem
                  </p>
                )}
              </div>
            </div>

            {redeemMessage && !showRedeemModal && (
              <div className={`mt-4 p-4 rounded-xl border-2 flex items-start gap-3 ${
                redeemMessage.type === 'success' ? 'bg-green-50 border-green-300' : 'bg-red-50 border-red-300'
              }`}>
                {redeemMessage.type === 'success'
                  ? <CheckCircle className="w-5 h-5 text-green-600 flex-shrink-0 mt-0.5" />
                  : <AlertCircle className="w-5 h-5 text-red-600 flex-shrink-0 mt-0.5" />}
                <p className={`text-sm font-medium ${redeemMessage.type === 'success' ? 'text-green-900' : 'text-red-900'}`}>
                  {redeemMessage.text}
                </p>
              </div>
            )}
          </div>

          {/* Tabs */}
          <div className="flex items-center justify-between mb-4 flex-wrap gap-3">
            <div className="flex gap-1 bg-gray-100 rounded-xl p-1">
              {([
                ['active', 'Active', totals?.activeCount ?? 0],
                ['claimed', 'Claimed/Expired', totals?.claimedCount ?? 0],
                ['redemption', 'Redemption', redemptionRows.length],
              ] as const).map(([key, label, count]) => (
                <button
                  key={key}
                  onClick={() => setTab(key)}
                  className={`px-4 py-2 rounded-lg text-sm font-medium transition-colors flex items-center gap-2 ${
                    tab === key ? 'bg-white text-[#8c76f0] shadow-sm border-2 border-[#8c76f0]' : 'text-gray-600 hover:text-gray-900 border-2 border-transparent'
                  }`}
                >
                  {key === 'active' ? <Clock className="w-4 h-4" /> : key === 'claimed' ? <AlertCircle className="w-4 h-4" /> : <Repeat className="w-4 h-4" />}
                  {label}
                  <span className="text-xs bg-gray-200 text-gray-600 px-1.5 py-0.5 rounded-full">{count}</span>
                </button>
              ))}
            </div>
            <button
              onClick={fetchRewards}
              className="flex items-center gap-2 px-4 py-2 border border-gray-200 rounded-lg text-sm text-gray-600 hover:bg-gray-50 transition-colors"
            >
              <RefreshCw className="w-4 h-4" />Refresh
            </button>
          </div>

          {/* Table */}
          {tab === 'redemption' ? (
            <div className="bg-white rounded-2xl border-2 border-gray-300 overflow-hidden">
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b-2 border-gray-200 text-left text-xs text-gray-500 uppercase tracking-wide bg-gray-50">
                      <th className="px-6 py-3">Amount</th>
                      <th className="px-6 py-3">Redeemed On</th>
                      <th className="px-6 py-3">Gift Card Details</th>
                      <th className="px-6 py-3">Delivered</th>
                    </tr>
                  </thead>
                  <tbody>
                    {redemptionRows.length === 0 ? (
                      <tr>
                        <td colSpan={4} className="px-6 py-12 text-center text-gray-400">
                          <Gift className="w-10 h-10 mx-auto mb-3 text-gray-300" />
                          No redemptions yet.
                        </td>
                      </tr>
                    ) : (
                      redemptionRows
                        .slice()
                        .sort((a, b) => new Date(b.redeemedAt || 0).getTime() - new Date(a.redeemedAt || 0).getTime())
                        .map((r) => (
                          <tr key={r.id} className="border-b border-gray-100 hover:bg-gray-50 transition-colors">
                            <td className="px-6 py-3 font-semibold text-gray-900">₹{fmt(r.amount)}</td>
                            <td className="px-6 py-3 text-gray-600">{fmtDate(r.redeemedAt)}</td>
                            <td className="px-6 py-3 text-gray-800 max-w-xs break-words">
                              {r.delivered && r.giftCardDetails ? (
                                <span className="flex items-start gap-1.5">
                                  <CreditCard className="w-4 h-4 text-[#8c76f0] flex-shrink-0 mt-0.5" />
                                  {r.giftCardDetails}
                                </span>
                              ) : (
                                <span className="text-gray-400 italic">Awaiting gift card details</span>
                              )}
                            </td>
                            <td className="px-6 py-3">
                              {r.delivered ? (
                                <span className="text-green-700 font-medium flex items-center gap-1">
                                  <PackageCheck className="w-3.5 h-3.5" />Yes
                                </span>
                              ) : (
                                <span className="text-amber-700 font-medium">Pending</span>
                              )}
                            </td>
                          </tr>
                        ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          ) : (
            <div className="bg-white rounded-2xl border-2 border-gray-300 overflow-hidden">
              <div className="overflow-x-auto">
                <table className="w-full text-sm">
                  <thead>
                    <tr className="border-b-2 border-gray-200 text-left text-xs text-gray-500 uppercase tracking-wide bg-gray-50">
                      <th className="px-6 py-3">Amount</th>
                      <th className="px-6 py-3">Received On</th>
                      <th className="px-6 py-3">Purpose</th>
                      <th className="px-6 py-3">{tab === 'claimed' ? 'Used/Expired On' : 'Expiry Date'}</th>
                      {tab === 'claimed' && <th className="px-6 py-3">Status</th>}
                    </tr>
                  </thead>
                  <tbody>
                    {rows.length === 0 ? (
                      <tr>
                        <td colSpan={tab === 'claimed' ? 5 : 4} className="px-6 py-12 text-center text-gray-400">
                          <Gift className="w-10 h-10 mx-auto mb-3 text-gray-300" />
                          No {tab} rewards right now.
                        </td>
                      </tr>
                    ) : (
                      rows
                        .slice()
                        .sort((a, b) => new Date(
                          tab === 'claimed' ? (b.usedOn || b.expiryDate || 0) : (b.receivedOn || 0)
                        ).getTime() - new Date(
                          tab === 'claimed' ? (a.usedOn || a.expiryDate || 0) : (a.receivedOn || 0)
                        ).getTime())
                        .map((r) => (
                          <tr key={r.id} className="border-b border-gray-100 hover:bg-gray-50 transition-colors">
                            <td className="px-6 py-3 font-semibold text-gray-900">₹{fmt(r.amount)}</td>
                            <td className="px-6 py-3 text-gray-600">{fmtDate(r.receivedOn)}</td>
                            <td className="px-6 py-3">
                              <div className="flex items-center gap-2 flex-wrap">
                                <TypeBadge type={r.type} />
                                <span className="text-gray-800">{r.purpose}</span>
                              </div>
                            </td>
                            <td className="px-6 py-3 text-gray-600">
                              {tab === 'claimed' ? fmtDate(r.usedOn || r.expiryDate) : fmtDate(r.expiryDate)}
                            </td>
                            {tab === 'claimed' && (
                              <td className="px-6 py-3">
                                {r.state === 'used' ? (
                                  <span className="text-[#8c76f0] font-medium">Used</span>
                                ) : (
                                  <span className="text-gray-500">Expired</span>
                                )}
                              </td>
                            )}
                          </tr>
                        ))
                    )}
                  </tbody>
                </table>
              </div>
            </div>
          )}
        </>
      )}

      {/* Redeem Amount Modal */}
      {showRedeemModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/50">
          <div className="bg-white rounded-2xl border-2 border-gray-300 w-full max-w-md p-6">
            <div className="flex items-center gap-3 mb-4">
              <div className="w-10 h-10 bg-gradient-to-r from-purple-50 to-violet-50 rounded-xl flex items-center justify-center">
                <IndianRupee className="w-5 h-5 text-[#8c76f0]" />
              </div>
              <div>
                <h2 className="text-lg font-semibold text-gray-900">Redeem Rewards</h2>
                <p className="text-xs text-gray-500">Enter the amount you want to redeem</p>
              </div>
            </div>

            <div className="mb-2">
              <label className="block text-sm font-medium text-gray-700 mb-2">Redemption Amount (₹)</label>
              <div className="relative">
                <IndianRupee className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-gray-400" />
                <input
                  type="number"
                  min={data?.redeem.minRedeemAmount ?? 0}
                  step={REDEEM_STEP}
                  value={redeemAmount}
                  onChange={(e) => setRedeemAmount(e.target.value)}
                  onKeyDown={(e) => { if (e.key === 'Enter') submitRedeem(); }}
                  className="w-full pl-9 pr-4 py-2.5 border-2 border-gray-300 rounded-xl focus:border-[#8c76f0] focus:ring-4 focus:ring-purple-50 outline-none transition-all"
                  placeholder="e.g. 1000"
                  autoFocus
                />
              </div>
              <p className="text-xs text-gray-500 mt-1">
                Must be a multiple of 100. Active balance: <span className="font-semibold text-gray-700">₹{fmt(totals?.activeTotal ?? 0)}</span>
                {data?.redeem.minRedeemAmount ? <> — minimum: <span className="font-semibold text-gray-700">₹{fmt(data.redeem.minRedeemAmount)}</span></> : null}
              </p>
            </div>

            {redeemMessage?.type === 'error' && (
              <div className="mt-3 p-3 rounded-xl border-2 border-red-300 bg-red-50 flex items-start gap-2">
                <AlertCircle className="w-4 h-4 text-red-600 flex-shrink-0 mt-0.5" />
                <p className="text-sm font-medium text-red-900">{redeemMessage.text}</p>
              </div>
            )}

            <div className="flex justify-end gap-3 mt-6">
              <button
                onClick={() => { setShowRedeemModal(false); setRedeemMessage(null); }}
                disabled={redeeming}
                className="px-5 py-2.5 border-2 border-gray-200 rounded-xl text-sm font-medium text-gray-600 hover:bg-gray-50 transition-colors disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                onClick={submitRedeem}
                disabled={redeeming || !amountValid}
                className="flex items-center gap-2 px-6 py-2.5 bg-gradient-to-r from-[#8c76f0] to-[#7c63e0] text-white rounded-xl font-semibold text-sm hover:opacity-90 transition-opacity disabled:opacity-40 disabled:cursor-not-allowed"
              >
                {redeeming ? <Loader2 className="w-4 h-4 animate-spin" /> : <BadgeCheck className="w-4 h-4" />}
                Confirm Redeem
              </button>
            </div>
          </div>
        </div>
      )}
    </main>
  );
}
