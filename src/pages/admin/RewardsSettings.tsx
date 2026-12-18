import { useState, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Gift,
  Save,
  AlertCircle,
  CheckCircle,
  Loader2,
  PartyPopper,
  Users,
  Repeat,
  IndianRupee,
  Download,
  Upload,
  CreditCard,
} from 'lucide-react';
import AdminLayout from './AdminLayout';
import { useAdminPermission } from './useAdminPermission';
import { downloadCsv } from '../../utils/csvExport';

interface RewardsSettings {
  welcome_enabled: boolean;
  welcome_amount: number | string;
  welcome_expiry_days: number | string;
  referral_enabled: boolean;
  referral_frequency: 'first_eligible_transaction' | 'every_eligible_transaction';
  referral_basis: 'transaction_amount' | 'platform_fees';
  referral_percentage: number | string;
  referral_min_transaction: number | string;
  referral_max_transaction: number | string | null;
  referral_max_reward_per_transaction: number | string | null;
  referral_expiry_days: number | string;
  referral_payment_options: string[];
  redeem_enabled: boolean;
  min_redeem_amount: number | string;
}

const EMPTY: RewardsSettings = {
  welcome_enabled: false,
  welcome_amount: '',
  welcome_expiry_days: 30,
  referral_enabled: false,
  referral_frequency: 'first_eligible_transaction',
  referral_basis: 'transaction_amount',
  referral_percentage: '',
  referral_min_transaction: '',
  referral_max_transaction: '',
  referral_max_reward_per_transaction: '',
  referral_expiry_days: 30,
  referral_payment_options: [],
  redeem_enabled: false,
  min_redeem_amount: '',
};

interface PaymentOption {
  id: string;
  category_name: string;
  is_enabled: boolean;
}

interface RedemptionRecord {
  id: string;
  firstName: string;
  lastName: string;
  email: string;
  mobile: string;
  amount: number;
  status: string;
  giftCardDetails: string | null;
  deliveredAt: string | null;
  createdAt: string;
}

function Toggle({ checked, onChange, disabled }: { checked: boolean; onChange: (v: boolean) => void; disabled?: boolean }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      disabled={disabled}
      onClick={() => onChange(!checked)}
      className={`relative inline-flex h-6 w-11 flex-shrink-0 rounded-full border-2 border-transparent transition-colors ${checked ? 'bg-[#8c76f0]' : 'bg-gray-200'} ${disabled ? 'opacity-50 cursor-not-allowed' : 'cursor-pointer'}`}
    >
      <span
        className={`pointer-events-none inline-block h-5 w-5 transform rounded-full bg-white shadow ring-0 transition-transform ${checked ? 'translate-x-5' : 'translate-x-0'}`}
      />
    </button>
  );
}

function SectionCard({ icon: Icon, title, subtitle, children }: {
  icon: any; title: string; subtitle?: string; children: React.ReactNode;
}) {
  return (
    <div className="bg-white rounded-2xl border-2 border-gray-300 hover:border-[#8c76f0] p-6 transition-all hover:shadow-xl mb-6">
      <div className="flex items-center gap-3 pb-4 mb-6 border-b border-gray-200">
        <div className="w-10 h-10 bg-gradient-to-r from-purple-50 to-violet-50 rounded-xl flex items-center justify-center">
          <Icon className="w-5 h-5 text-[#8c76f0]" />
        </div>
        <div>
          <h2 className="text-lg font-semibold text-gray-900">{title}</h2>
          {subtitle && <p className="text-xs text-gray-500">{subtitle}</p>}
        </div>
      </div>
      {children}
    </div>
  );
}

function Field({ label, hint, children }: { label: string; hint?: string; children: React.ReactNode }) {
  return (
    <div>
      <label className="block text-sm font-medium text-gray-700 mb-2">{label}</label>
      {children}
      {hint && <p className="text-xs text-gray-500 mt-1">{hint}</p>}
    </div>
  );
}

const inputCls = "w-full px-4 py-2.5 border-2 border-gray-300 rounded-xl focus:border-[#8c76f0] focus:ring-4 focus:ring-purple-50 outline-none transition-all";

function fmtAmt(amount: number) {
  return amount.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

function fmtDt(iso: string | null | undefined) {
  if (!iso) return '—';
  return new Date(iso).toLocaleString('en-IN', {
    day: '2-digit', month: 'short', year: 'numeric',
    hour: '2-digit', minute: '2-digit', hour12: true,
  });
}

export default function RewardsSettings() {
  const navigate = useNavigate();
  const adminId = sessionStorage.getItem('adminId');
  const { loading: permLoading, canEdit } = useAdminPermission('rewards-settings');

  useEffect(() => {
    if (!adminId) navigate('/admin/login');
  }, [adminId, navigate]);

  const [settings, setSettings] = useState<RewardsSettings>(EMPTY);
  const [paymentOptions, setPaymentOptions] = useState<PaymentOption[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [message, setMessage] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  useEffect(() => {
    fetchSettings();
  }, []);

  const fetchSettings = async () => {
    try {
      const response = await fetch(
        `${import.meta.env.VITE_SUPABASE_URL}/functions/v1/admin-get-rewards-settings`,
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${import.meta.env.VITE_SUPABASE_ANON_KEY}`,
            'Content-Type': 'application/json',
            'x-pbc-admin-session': sessionStorage.getItem('pbc_admin_session') || localStorage.getItem('pbc_admin_session') || '',
          },
          body: JSON.stringify({ adminId }),
        }
      );
      const data = await response.json();
      if (response.ok && data.settings) {
        setSettings({ ...EMPTY, ...data.settings });
        setPaymentOptions(data.paymentOptions || []);
      } else {
        setMessage({ type: 'error', text: data.error || 'Failed to load rewards settings' });
      }
    } catch {
      setMessage({ type: 'error', text: 'An error occurred while loading rewards settings' });
    } finally {
      setLoading(false);
    }
  };

  const getClientIp = async () => {
    try {
      const response = await fetch('https://api.ipify.org?format=json');
      const data = await response.json();
      return data.ip;
    } catch {
      return 'Unknown';
    }
  };

  const handleSave = async () => {
    setSaving(true);
    setMessage(null);
    try {
      const ip_address = await getClientIp();
      const response = await fetch(
        `${import.meta.env.VITE_SUPABASE_URL}/functions/v1/admin-save-rewards-settings`,
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${import.meta.env.VITE_SUPABASE_ANON_KEY}`,
            'Content-Type': 'application/json',
            'x-pbc-admin-session': sessionStorage.getItem('pbc_admin_session') || localStorage.getItem('pbc_admin_session') || '',
          },
          body: JSON.stringify({ adminId, settings, ip_address }),
        }
      );
      const data = await response.json();
      if (response.ok) {
        setMessage({ type: 'success', text: 'Rewards settings saved successfully' });
        fetchSettings();
      } else {
        setMessage({ type: 'error', text: data.error || 'Failed to save rewards settings' });
      }
    } catch {
      setMessage({ type: 'error', text: 'An error occurred while saving rewards settings' });
    } finally {
      setSaving(false);
    }
  };

  const update = <K extends keyof RewardsSettings>(field: K, value: RewardsSettings[K]) => {
    setSettings((prev) => ({ ...prev, [field]: value }));
  };

  const togglePaymentOption = (name: string) => {
    const list = settings.referral_payment_options || [];
    update('referral_payment_options', list.includes(name) ? list.filter((n) => n !== name) : [...list, name]);
  };

  // Redeem details download + gift card upload
  const [redemptions, setRedemptions] = useState<RedemptionRecord[]>([]);
  const [redemptionsLoading, setRedemptionsLoading] = useState(false);
  const [uploadTarget, setUploadTarget] = useState<RedemptionRecord | null>(null);
  const [giftCardInput, setGiftCardInput] = useState('');
  const [uploading, setUploading] = useState(false);

  const fetchRedemptions = async () => {
    setRedemptionsLoading(true);
    try {
      const response = await fetch(
        `${import.meta.env.VITE_SUPABASE_URL}/functions/v1/admin-get-redemptions`,
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${import.meta.env.VITE_SUPABASE_ANON_KEY}`,
            'Content-Type': 'application/json',
            'x-pbc-admin-session': sessionStorage.getItem('pbc_admin_session') || localStorage.getItem('pbc_admin_session') || '',
          },
          body: JSON.stringify({ adminId }),
        }
      );
      const data = await response.json();
      if (response.ok) {
        setRedemptions(data.redemptions || []);
        return data.redemptions || [];
      }
      setMessage({ type: 'error', text: data.error || 'Failed to load redeem details' });
    } catch {
      setMessage({ type: 'error', text: 'An error occurred while loading redeem details' });
    } finally {
      setRedemptionsLoading(false);
    }
    return [];
  };

  const handleDownloadRedemptions = async () => {
    const rows = await fetchRedemptions();
    if (rows.length === 0 && redemptionsLoading) return;
    downloadCsv(
      `redeem-details-${new Date().toISOString().slice(0, 10)}.csv`,
      ['First Name', 'Last Name', 'Email', 'Mobile Number', 'Redeem Amount'],
      rows.map((r: RedemptionRecord) => [
        r.firstName,
        r.lastName,
        r.email,
        r.mobile,
        r.amount.toFixed(2),
      ])
    );
  };

  const handleUploadGiftCard = async () => {
    if (!uploadTarget || uploading) return;
    setUploading(true);
    try {
      const response = await fetch(
        `${import.meta.env.VITE_SUPABASE_URL}/functions/v1/admin-upload-gift-card`,
        {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${import.meta.env.VITE_SUPABASE_ANON_KEY}`,
            'Content-Type': 'application/json',
            'x-pbc-admin-session': sessionStorage.getItem('pbc_admin_session') || localStorage.getItem('pbc_admin_session') || '',
          },
          body: JSON.stringify({ adminId, redemptionId: uploadTarget.id, giftCardDetails: giftCardInput }),
        }
      );
      const data = await response.json();
      if (response.ok && data.success) {
        setMessage({ type: 'success', text: 'Gift card details saved and marked as delivered' });
        setUploadTarget(null);
        setGiftCardInput('');
        fetchRedemptions();
      } else {
        setMessage({ type: 'error', text: data.error || 'Failed to upload gift card details' });
      }
    } catch {
      setMessage({ type: 'error', text: 'An error occurred while uploading gift card details' });
    } finally {
      setUploading(false);
    }
  };

  if (permLoading) return null;

  if (loading) {
    return (
      <AdminLayout>
        <div className="flex items-center justify-center min-h-[400px]">
          <Loader2 className="w-8 h-8 text-[#8c76f0] animate-spin" />
        </div>
      </AdminLayout>
    );
  }

  return (
    <AdminLayout>
      <div className="max-w-6xl">
        {/* Header */}
        <div className="mb-8">
          <div className="flex items-center gap-3 mb-2">
            <div className="w-10 h-10 bg-gradient-to-r from-[#8c76f0] to-[#7c63e0] rounded-xl flex items-center justify-center">
              <Gift className="w-5 h-5 text-white" />
            </div>
            <h1 className="text-2xl font-bold text-gray-900">Rewards Setting</h1>
          </div>
          <p className="text-gray-600 text-sm mt-1 ml-[52px]">
            Configure welcome rewards, referral commission and how users redeem rewards
          </p>
        </div>

        {/* Alert */}
        {message && (
          <div
            className={`mb-6 p-4 rounded-xl border-2 flex items-start gap-3 ${
              message.type === 'success' ? 'bg-green-50 border-green-300' : 'bg-red-50 border-red-300'
            }`}
          >
            {message.type === 'success' ? (
              <CheckCircle className="w-5 h-5 text-green-600 flex-shrink-0 mt-0.5" />
            ) : (
              <AlertCircle className="w-5 h-5 text-red-600 flex-shrink-0 mt-0.5" />
            )}
            <p className={`text-sm font-medium ${message.type === 'success' ? 'text-green-900' : 'text-red-900'}`}>
              {message.text}
            </p>
          </div>
        )}

        {/* Section 1: Welcome Reward Settings */}
        <SectionCard icon={PartyPopper} title="Welcome Reward Settings" subtitle="One-time reward granted when a user completes KYC verification">
          <div className="flex items-center justify-between mb-6">
            <div>
              <p className="text-sm font-medium text-gray-900">Enable Welcome Reward</p>
              <p className="text-xs text-gray-500">Grant a one-time reward when a user's KYC is fully approved</p>
            </div>
            <Toggle checked={settings.welcome_enabled} onChange={(v) => update('welcome_enabled', v)} disabled={!canEdit} />
          </div>

          <div className={`grid grid-cols-1 md:grid-cols-2 gap-6 transition-opacity ${settings.welcome_enabled ? '' : 'opacity-50 pointer-events-none'}`}>
            <Field label="Amount (₹)" hint="Fixed reward amount credited once per user">
              <input
                type="number"
                min="0"
                step="0.01"
                value={settings.welcome_amount}
                onChange={(e) => update('welcome_amount', e.target.value)}
                className={inputCls}
                placeholder="e.g. 100"
              />
            </Field>
            <Field label="Expiry Days (if not redeemed)" hint="Days before an un-redeemed welcome reward expires">
              <input
                type="number"
                min="1"
                step="1"
                value={settings.welcome_expiry_days}
                onChange={(e) => update('welcome_expiry_days', e.target.value)}
                className={inputCls}
                placeholder="e.g. 30"
              />
            </Field>
          </div>
        </SectionCard>

        {/* Section 2: Referral Commission Settings */}
        <SectionCard icon={Users} title="Referral Commission Settings" subtitle="Reward the referrer when a referred user completes eligible transactions">
          <div className="flex items-center justify-between mb-6">
            <div>
              <p className="text-sm font-medium text-gray-900">Enable Referral Commission</p>
              <p className="text-xs text-gray-500">Pay commission to users whose referred contacts complete transactions</p>
            </div>
            <Toggle checked={settings.referral_enabled} onChange={(v) => update('referral_enabled', v)} disabled={!canEdit} />
          </div>

          <div className={`space-y-6 transition-opacity ${settings.referral_enabled ? '' : 'opacity-50 pointer-events-none'}`}>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
              <Field label="Reward Frequency" hint="Whether the referrer earns on the referred user's first eligible transaction or every one">
                <select
                  value={settings.referral_frequency}
                  onChange={(e) => update('referral_frequency', e.target.value as RewardsSettings['referral_frequency'])}
                  className={inputCls}
                >
                  <option value="first_eligible_transaction">First Eligible Transaction</option>
                  <option value="every_eligible_transaction">Every Eligible Transaction</option>
                </select>
              </Field>
              <Field label="Calculation Basis" hint="Reward is calculated as a percentage of this amount">
                <select
                  value={settings.referral_basis}
                  onChange={(e) => update('referral_basis', e.target.value as RewardsSettings['referral_basis'])}
                  className={inputCls}
                >
                  <option value="transaction_amount">Transaction Amount</option>
                  <option value="platform_fees">Platform Fees</option>
                </select>
              </Field>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
              <Field label="Reward Percentage (%)" hint="e.g. 2 means 2% of the calculation basis">
                <input
                  type="number"
                  min="0"
                  max="100"
                  step="0.01"
                  value={settings.referral_percentage}
                  onChange={(e) => update('referral_percentage', e.target.value)}
                  className={inputCls}
                  placeholder="e.g. 2"
                />
              </Field>
              <Field label="Reward Expiry (In Days, if not redeemed)" hint="Days before an un-redeemed referral reward expires">
                <input
                  type="number"
                  min="1"
                  step="1"
                  value={settings.referral_expiry_days}
                  onChange={(e) => update('referral_expiry_days', e.target.value)}
                  className={inputCls}
                  placeholder="e.g. 30"
                />
              </Field>
            </div>

            <div className="grid grid-cols-1 md:grid-cols-3 gap-6">
              <Field label="Minimum Transaction Amount (₹)" hint="Transactions below this do not earn a reward">
                <input
                  type="number"
                  min="0"
                  step="0.01"
                  value={settings.referral_min_transaction}
                  onChange={(e) => update('referral_min_transaction', e.target.value)}
                  className={inputCls}
                  placeholder="e.g. 500"
                />
              </Field>
              <Field label="Maximum Transaction Amount (₹)" hint="Leave empty for no upper limit">
                <input
                  type="number"
                  min="0"
                  step="0.01"
                  value={settings.referral_max_transaction ?? ''}
                  onChange={(e) => update('referral_max_transaction', e.target.value === '' ? null : e.target.value)}
                  className={inputCls}
                  placeholder="No limit"
                />
              </Field>
              <Field label="Maximum Reward Per Transaction (₹)" hint="Caps the reward from a single transaction. Leave empty for no cap">
                <input
                  type="number"
                  min="0"
                  step="0.01"
                  value={settings.referral_max_reward_per_transaction ?? ''}
                  onChange={(e) => update('referral_max_reward_per_transaction', e.target.value === '' ? null : e.target.value)}
                  className={inputCls}
                  placeholder="No limit"
                />
              </Field>
            </div>

            <Field
              label="Applicable Payment Options"
              hint="Referral rewards apply only to transactions using the selected options. Leave all unchecked to apply to every option."
            >
              <div className="border-2 border-gray-200 rounded-xl p-4 max-h-72 overflow-y-auto flex flex-col gap-2">
                {paymentOptions.length === 0 && (
                  <p className="text-sm text-gray-400">No payment options configured.</p>
                )}
                {paymentOptions.map((opt) => (
                  <label
                    key={opt.id}
                    className={`flex items-center gap-2.5 px-3 py-2 rounded-lg border-2 cursor-pointer transition-colors text-sm ${
                      settings.referral_payment_options?.includes(opt.category_name)
                        ? 'border-[#8c76f0] bg-purple-50 text-gray-900'
                        : 'border-gray-200 text-gray-600 hover:border-gray-300'
                    }`}
                  >
                    <input
                      type="checkbox"
                      checked={settings.referral_payment_options?.includes(opt.category_name) || false}
                      onChange={() => togglePaymentOption(opt.category_name)}
                      disabled={!canEdit}
                      className="h-4 w-4 accent-[#8c76f0]"
                    />
                    <span className="truncate">{opt.category_name}</span>
                    {!opt.is_enabled && (
                      <span className="text-[10px] text-gray-400 ml-auto flex-shrink-0">disabled</span>
                    )}
                  </label>
                ))}
              </div>
            </Field>
          </div>
        </SectionCard>

        {/* Section 3: Redemption Settings */}
        <SectionCard icon={Repeat} title="Redemption Settings" subtitle="Control how users redeem their active rewards">
          <div className="flex items-center justify-between mb-6">
            <div>
              <p className="text-sm font-medium text-gray-900">Enable Redeem Option</p>
              <p className="text-xs text-gray-500">When off, users can see their rewards but cannot redeem them</p>
            </div>
            <Toggle checked={settings.redeem_enabled} onChange={(v) => update('redeem_enabled', v)} disabled={!canEdit} />
          </div>

          <div className={`transition-opacity ${settings.redeem_enabled ? '' : 'opacity-50 pointer-events-none'}`}>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-6">
              <Field label="Minimum Redeem Amount (₹)" hint="Users need at least this much in active rewards to redeem">
                <div className="relative">
                  <IndianRupee className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-gray-400" />
                  <input
                    type="number"
                    min="0"
                    step="0.01"
                    value={settings.min_redeem_amount}
                    onChange={(e) => update('min_redeem_amount', e.target.value)}
                    className={`${inputCls} pl-9`}
                    placeholder="e.g. 500"
                  />
                </div>
              </Field>
            </div>
          </div>
        </SectionCard>

        {/* Section 4: Redeem Details & Gift Card Delivery */}
        <SectionCard icon={CreditCard} title="Redeem Details & Gift Card Delivery" subtitle="Download redeemed rewards and deliver gift cards to users">
          <div className="flex flex-wrap gap-3 mb-6">
            <button
              onClick={handleDownloadRedemptions}
              disabled={redemptionsLoading}
              className="flex items-center gap-2 px-5 py-2.5 border-2 border-gray-300 rounded-xl text-sm font-semibold text-gray-700 hover:border-[#8c76f0] hover:text-[#8c76f0] transition-colors disabled:opacity-50"
            >
              {redemptionsLoading ? <Loader2 className="w-4 h-4 animate-spin" /> : <Download className="w-4 h-4" />}
              Download Redeem Details
            </button>
            <button
              onClick={fetchRedemptions}
              disabled={redemptionsLoading}
              className="flex items-center gap-2 px-5 py-2.5 border-2 border-gray-300 rounded-xl text-sm font-semibold text-gray-700 hover:border-[#8c76f0] hover:text-[#8c76f0] transition-colors disabled:opacity-50"
            >
              {redemptionsLoading ? <Loader2 className="w-4 h-4 animate-spin" /> : <Gift className="w-4 h-4" />}
              Upload Rewards Card Details
            </button>
          </div>

          {redemptions.length > 0 ? (
            <div className="overflow-x-auto border-2 border-gray-200 rounded-xl">
              <table className="w-full text-sm">
                <thead>
                  <tr className="border-b-2 border-gray-200 text-left text-xs text-gray-500 uppercase tracking-wide bg-gray-50">
                    <th className="px-4 py-3">User</th>
                    <th className="px-4 py-3">Email</th>
                    <th className="px-4 py-3">Mobile</th>
                    <th className="px-4 py-3">Amount</th>
                    <th className="px-4 py-3">Redeemed On</th>
                    <th className="px-4 py-3">Gift Card</th>
                    <th className="px-4 py-3">Action</th>
                  </tr>
                </thead>
                <tbody>
                  {redemptions.map((r) => (
                    <tr key={r.id} className="border-b border-gray-100 hover:bg-gray-50 transition-colors">
                      <td className="px-4 py-3 font-medium text-gray-900">{[r.firstName, r.lastName].filter(Boolean).join(' ') || '—'}</td>
                      <td className="px-4 py-3 text-gray-600">{r.email || '—'}</td>
                      <td className="px-4 py-3 text-gray-600">{r.mobile || '—'}</td>
                      <td className="px-4 py-3 font-semibold text-gray-900">₹{fmtAmt(r.amount)}</td>
                      <td className="px-4 py-3 text-gray-600">{fmtDt(r.createdAt)}</td>
                      <td className="px-4 py-3">
                        {r.status === 'delivered' ? (
                          <span className="text-green-700 font-medium">Delivered</span>
                        ) : (
                          <span className="text-amber-700 font-medium">Pending</span>
                        )}
                      </td>
                      <td className="px-4 py-3">
                        <button
                          onClick={() => { setUploadTarget(r); setGiftCardInput(r.giftCardDetails || ''); }}
                          className="flex items-center gap-1.5 px-3 py-1.5 bg-[#8c76f0] text-white rounded-lg text-xs font-semibold hover:opacity-90 transition-opacity"
                        >
                          <Upload className="w-3.5 h-3.5" />
                          {r.status === 'delivered' ? 'Update Details' : 'Upload Details'}
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : (
            <p className="text-sm text-gray-500">
              No redemptions yet. Click "Upload Rewards Card Details" to load the latest redemption list.
            </p>
          )}
        </SectionCard>

        {/* Save */}
        <div className="flex justify-end">
          <button
            onClick={handleSave}
            disabled={saving || !canEdit}
            className="flex items-center gap-2 px-6 py-3 bg-gradient-to-r from-[#8c76f0] to-[#7c63e0] text-white rounded-xl font-semibold text-sm hover:opacity-90 transition-opacity disabled:opacity-50"
          >
            {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />}
            Save Settings
          </button>
        </div>
      </div>

      {/* Gift Card Upload Modal */}
      {uploadTarget && (
        <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-black/50">
          <div className="bg-white rounded-2xl border-2 border-gray-300 w-full max-w-md p-6">
            <div className="flex items-center gap-3 mb-4">
              <div className="w-10 h-10 bg-gradient-to-r from-purple-50 to-violet-50 rounded-xl flex items-center justify-center">
                <CreditCard className="w-5 h-5 text-[#8c76f0]" />
              </div>
              <div>
                <h2 className="text-lg font-semibold text-gray-900">Gift Card Details</h2>
                <p className="text-xs text-gray-500">
                  {[uploadTarget.firstName, uploadTarget.lastName].filter(Boolean).join(' ') || 'User'} — ₹{fmtAmt(uploadTarget.amount)} redemption
                </p>
              </div>
            </div>
            <label className="block text-sm font-medium text-gray-700 mb-2">Gift Card Details</label>
            <textarea
              value={giftCardInput}
              onChange={(e) => setGiftCardInput(e.target.value)}
              rows={4}
              className="w-full px-4 py-2.5 border-2 border-gray-300 rounded-xl focus:border-[#8c76f0] focus:ring-4 focus:ring-purple-50 outline-none transition-all"
              placeholder="e.g. Gift card code, PIN or delivery reference"
            />
            <p className="text-xs text-gray-500 mt-1">
              Saving marks this redemption as <span className="font-semibold">delivered</span> and shows the details to the user in their Redemption tab.
            </p>
            <div className="flex justify-end gap-3 mt-6">
              <button
                onClick={() => { setUploadTarget(null); setGiftCardInput(''); }}
                disabled={uploading}
                className="px-5 py-2.5 border-2 border-gray-200 rounded-xl text-sm font-medium text-gray-600 hover:bg-gray-50 transition-colors disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                onClick={handleUploadGiftCard}
                disabled={uploading || !giftCardInput.trim()}
                className="flex items-center gap-2 px-6 py-2.5 bg-gradient-to-r from-[#8c76f0] to-[#7c63e0] text-white rounded-xl font-semibold text-sm hover:opacity-90 transition-opacity disabled:opacity-40 disabled:cursor-not-allowed"
              >
                {uploading ? <Loader2 className="w-4 h-4 animate-spin" /> : <Upload className="w-4 h-4" />}
                Save &amp; Mark Delivered
              </button>
            </div>
          </div>
        </div>
      )}
    </AdminLayout>
  );
}
