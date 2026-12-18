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
} from 'lucide-react';
import { useDashboardContext } from '../hooks/useDashboardContext';

interface RewardRow {
  id: string;
  amount: number;
  purpose: string;
  type: string;
  receivedOn: string;
  expiryDate?: string;
  redeemedAt?: string;
  count?: number;
}

interface RewardsData {
  totals: {
    activeCount: number;
    activeTotal: number;
    expiredCount: number;
    expiredTotal: number;
    redeemedCount: number;
    redeemedTotal: number;
  };
  redeem: {
    enabled: boolean;
    minRedeemAmount: number;
    canRedeem: boolean;
  };
  rewards: {
    active: RewardRow[];
    expired: RewardRow[];
    redemption: RewardRow[];
  };
}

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
  const [tab, setTab] = useState<'active' | 'expired' | 'redemption'>('active');
  const [redeeming, setRedeeming] = useState(false);
  const [redeemMessage, setRedeemMessage] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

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

  const handleRedeem = async () => {
    if (!data?.redeem.canRedeem || redeeming) return;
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
        body: JSON.stringify({ userId }),
      });
      const json = await res.json();
      if (res.ok && json.success) {
        setRedeemMessage({
          type: 'success',
          text: `Successfully redeemed ₹${fmt(json.redeemedTotal)} across ${json.redeemedCount} reward${json.redeemedCount !== 1 ? 's' : ''}.`,
        });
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
  const rows =
    tab === 'active' ? data?.rewards.active ?? [] :
    tab === 'expired' ? data?.rewards.expired ?? [] :
    data?.rewards.redemption ?? [];

  const redeemDisabled = !data?.redeem.enabled || !data?.redeem.canRedeem;
  const remainingToRedeem = data ? Math.max(0, data.redeem.minRedeemAmount - (totals?.activeTotal ?? 0)) : 0;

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
                  onClick={handleRedeem}
                  disabled={redeemDisabled || redeeming}
                  title={
                    !data?.redeem.enabled
                      ? 'Redemption is currently disabled'
                      : !data?.redeem.canRedeem
                      ? `You need ₹${fmt(data.redeem.minRedeemAmount)} in active rewards to redeem`
                      : 'Redeem all active rewards'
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

            {redeemMessage && (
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
                ['expired', 'Expired', totals?.expiredCount ?? 0],
                ['redemption', 'Redemption', totals?.redeemedCount ?? 0],
              ] as const).map(([key, label, count]) => (
                <button
                  key={key}
                  onClick={() => setTab(key)}
                  className={`px-4 py-2 rounded-lg text-sm font-medium transition-colors flex items-center gap-2 ${
                    tab === key ? 'bg-white text-[#8c76f0] shadow-sm border-2 border-[#8c76f0]' : 'text-gray-600 hover:text-gray-900 border-2 border-transparent'
                  }`}
                >
                  {key === 'active' ? <Clock className="w-4 h-4" /> : key === 'expired' ? <AlertCircle className="w-4 h-4" /> : <Repeat className="w-4 h-4" />}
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
          <div className="bg-white rounded-2xl border-2 border-gray-300 overflow-hidden">
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b-2 border-gray-200 text-left text-xs text-gray-500 uppercase tracking-wide bg-gray-50">
                    <th className="px-6 py-3">Amount</th>
                    <th className="px-6 py-3">
                      {tab === 'redemption' ? 'Redeemed On' : 'Received On'}
                    </th>
                    <th className="px-6 py-3">Purpose</th>
                    <th className="px-6 py-3">{tab === 'redemption' ? 'Redeemed' : 'Expiry Date'}</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.length === 0 ? (
                    <tr>
                      <td colSpan={4} className="px-6 py-12 text-center text-gray-400">
                        <Gift className="w-10 h-10 mx-auto mb-3 text-gray-300" />
                        No {tab} rewards {tab === 'redemption' ? 'yet' : 'right now'}.
                      </td>
                    </tr>
                  ) : (
                    rows
                      .slice()
                      .sort((a, b) => new Date(
                        tab === 'redemption' ? (b.redeemedAt || 0) : (b.receivedOn || 0)
                      ).getTime() - new Date(
                        tab === 'redemption' ? (a.redeemedAt || 0) : (a.receivedOn || 0)
                      ).getTime())
                      .map((r) => (
                        <tr key={r.id} className="border-b border-gray-100 hover:bg-gray-50 transition-colors">
                          <td className="px-6 py-3 font-semibold text-gray-900">₹{fmt(r.amount)}</td>
                          <td className="px-6 py-3 text-gray-600">{fmtDate(tab === 'redemption' ? r.redeemedAt : r.receivedOn)}</td>
                          <td className="px-6 py-3">
                            <div className="flex items-center gap-2 flex-wrap">
                              <TypeBadge type={r.type} />
                              <span className="text-gray-800">
                                {r.purpose}
                                {r.count && r.count > 1 ? (
                                  <span className="text-xs text-gray-500 ml-1">({r.count} rewards combined)</span>
                                ) : null}
                              </span>
                            </div>
                          </td>
                          <td className="px-6 py-3 text-gray-600">
                            {tab === 'redemption'
                              ? <span className="text-green-700 font-medium flex items-center gap-1"><CheckCircle className="w-3.5 h-3.5" />Yes</span>
                              : fmtDate(r.expiryDate)}
                          </td>
                        </tr>
                      ))
                  )}
                </tbody>
              </table>
            </div>
          </div>
        </>
      )}
    </main>
  );
}
