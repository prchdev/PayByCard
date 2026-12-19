import { useState, useEffect, useRef } from 'react';
import { useNavigate, useLocation } from 'react-router-dom';
import {
  Loader2,
  AlertCircle,
  CheckCircle,
  XCircle,
  Search,
  Calendar,
  Hash,
  IndianRupee,
  User,
  Building,
  ShieldCheck,
  ShieldAlert,
  RefreshCw,
  Wallet,
  ChevronLeft,
  ChevronRight,
  ChevronDown,
  X,
  Download,
  Upload,
  Filter,
} from 'lucide-react';
import AdminLayout from './AdminLayout';
import { useAdminPermission } from './useAdminPermission';
import BulkPayoutModal from './BulkPayoutModal';
import { downloadAxisBankPayoutTemplate } from '../../utils/axisBankExport';
import { useTableSort, SortableTh } from './TableSort';

interface PayoutRecord {
  id: string;
  payment_id?: string;
  payment_reference?: string;
  amount: number;
  charges?: number | null;
  gst?: number | null;
  total_amount?: number | null;
  net_amount: number;
  payout_reference: string;
  account_number: string;
  ifsc_code: string;
  account_holder_name: string;
  bank_name: string;
  transfer_type: string;
  status: string;
  payment_status?: string | null;
  created_at: string;
  is_payment_record?: boolean;
  auto_payout_failed?: boolean;
  gateway_transaction_id?: string | null;
  card_type?: string | null;
  card_last_four?: string | null;
  name_on_card?: string | null;
  gateway_environment?: string | null;
  sender: { full_name: string; email: string; mobile: string } | null;
  beneficiary: { beneficiary_name: string; account_number: string; ifsc_code: string; bank_name: string; mobile?: string | null; email?: string | null } | null;
  gateway: { gateway_name: string } | null;
  merchant_kyc: { status: string; pan_number: string; pan_photo_url: string; token?: string } | null;
  kyc_required?: boolean;
  payout_mode?: string | null;
  settlement_time?: string | null;
  expected_settlement_date?: string | null;
  expected_settlement_at?: string | null;
  gateway_settlement_status?: string | null;
}

interface ConfirmModalState {
  open: boolean;
  payout: PayoutRecord | null;
  action: 'confirm' | 'refund';
}

const PAGE_SIZE_OPTIONS = [10, 25, 50, 100];

function formatPayoutMode(mode: string | null | undefined): string {
  if (!mode) return '—';
  if (mode === 'payout') return 'Auto Payout';
  if (mode === 'payment_split') return 'Payment Split';
  if (mode === 'manual') return 'Manual';
  return mode;
}

function formatSettlementTime(t: string | null | undefined): string {
  if (!t) return '—';
  const s = t.trim().toUpperCase();
  if (s === 'INSTANT' || s === 'T+0') return 'Instant';
  if (s === 'T+1') return 'T+1 Day';
  if (s === 'T+2') return 'T+2 Days';
  if (s === 'T+3') return 'T+3 Days';
  if (s === 'T+4') return 'T+4 Days';
  if (s === 'T+5') return 'T+5 Days';
  return t;
}

function formatStatus(s: string | null | undefined): string {
  if (!s) return '—';
  const MAP: Record<string, string> = {
    completed: 'Completed',
    failed: 'Failed',
    cancelled: 'Transaction Failed',
    processing: 'Processing',
    pending: 'Processing',
    kyc_pending: 'Merchant Onboarding Required',
    merchant_kyc_review: 'Merchant KYC Pending',
    card_verification_pending: 'Card Verification Pending',
    card_verification_failed: 'Card Verification Failed',
    merchant_kyc_failed: 'Merchant KYC Failed',
    on_hold: 'On Hold',
    settlement_pending: 'Settlement In Progress',
    settlement_in_progress: 'Settlement In Progress',
    refunded: 'Refunded',
    refund_pending: 'To Be Refunded',
  };
  return MAP[s] ?? s.replace(/_/g, ' ').replace(/\b\w/g, c => c.toUpperCase());
}

function statusBadgeClass(s: string | null | undefined): string {
  const v = (s || '').toLowerCase();
  if (v === 'completed') return 'bg-green-100 text-green-700';
  if (v === 'refunded') return 'bg-blue-100 text-blue-700';
  if (v === 'failed' || v === 'cancelled') return 'bg-red-100 text-red-700';
  if (v.includes('pending') || v.includes('processing')) return 'bg-amber-100 text-amber-700';
  return 'bg-gray-100 text-gray-600';
}

// Formats an expected-settlement timestamp (instant = +2h, cycles = 11:00 PM IST).
// Falls back to a date-only value by assuming the 11:00 PM IST cut-off.
function fmtSettlementMoment(iso: string | null | undefined): string {
  if (!iso) return '';
  const full = String(iso).length > 10 ? iso : `${String(iso)}T17:30:00.000Z`;
  const d = new Date(full);
  if (isNaN(d.getTime())) return String(iso);
  return d.toLocaleString('en-IN', {
    day: '2-digit', month: 'short', year: 'numeric',
    hour: '2-digit', minute: '2-digit', hour12: true,
    timeZone: 'Asia/Kolkata',
  });
}

function downloadCSV(records: PayoutRecord[]) {
  const headers = [
    'Reference', 'Gateway', 'Payment Status', 'Card Last 4', 'Name on Card', 'Sender Name', 'Sender Email', 'Sender Mobile',
    'Beneficiary Name', 'Beneficiary Mobile', 'Beneficiary Email', 'Bank Name', 'Account Number', 'IFSC Code',
    'Base Amount', 'Charges', 'GST', 'Net Payout Amount',
    'Payout Mode', 'Settlement Time', 'Expected Settlement', 'Gateway Settlement Status', 'Date',
  ];
  const escape = (v: any) => {
    const s = String(v ?? '');
    return s.includes(',') || s.includes('"') || s.includes('\n') ? `"${s.replace(/"/g, '""')}"` : s;
  };
  const GATEWAY_STTLMT_LABELS: Record<string, string> = {
    settled: 'Settled', captured: 'Captured', paid: 'Paid',
    not_captured: 'Not Captured', not_paid: 'Not Paid',
    refunded: 'Refunded', check_failed: 'Check Failed',
    no_tx_id: 'No Tx ID', not_applicable: 'N/A',
  };
  const rows = records.map(p => [
    p.payment_reference || p.payout_reference || '',
    p.gateway?.gateway_name || '',
    p.payment_status || p.status || '',
    p.card_last_four || '',
    p.name_on_card || '',
    p.sender?.full_name || '',
    p.sender?.email || '',
    p.sender?.mobile || '',
    p.beneficiary?.beneficiary_name || p.account_holder_name || '',
    p.beneficiary?.mobile || '',
    p.beneficiary?.email || '',
    p.beneficiary?.bank_name || p.bank_name || '',
    p.beneficiary?.account_number || p.account_number || '',
    p.beneficiary?.ifsc_code || p.ifsc_code || '',
    p.amount,
    p.charges ?? '',
    p.gst ?? '',
    p.net_amount || p.amount,
    p.payout_mode || '',
    p.settlement_time || '',
    (p.expected_settlement_date && !['failed', 'cancelled'].includes(p.payment_status || p.status)) ? fmtSettlementMoment(p.expected_settlement_at || p.expected_settlement_date) : '',
    p.gateway_settlement_status ? (GATEWAY_STTLMT_LABELS[p.gateway_settlement_status] || p.gateway_settlement_status) : '',
    fmtDate(p.created_at),
  ].map(escape).join(','));
  const csv = [headers.join(','), ...rows].join('\n');
  const blob = new Blob([csv], { type: 'text/csv;charset=utf-8;' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `manual-payouts-${new Date().toISOString().split('T')[0]}.csv`;
  a.click();
  URL.revokeObjectURL(url);
}

function fmtAmt(v: number) {
  return Number(v).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

function fmtDate(iso: string) {
  return new Date(iso).toLocaleString('en-IN', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', hour12: true });
}

function GatewaySettlementBadge({ status }: { status: string | null | undefined }) {
  if (!status) return <span className="text-xs text-gray-400">—</span>;
  const map: Record<string, { label: string; cls: string }> = {
    settled:        { label: 'Settled',          cls: 'bg-green-100 text-green-700' },
    captured:       { label: 'Captured',         cls: 'bg-blue-100 text-blue-700' },
    paid:           { label: 'Paid',             cls: 'bg-blue-100 text-blue-700' },
    not_captured:   { label: 'Not Captured',     cls: 'bg-amber-100 text-amber-700' },
    not_paid:       { label: 'Not Paid',         cls: 'bg-amber-100 text-amber-700' },
    check_failed:   { label: 'Check Failed',     cls: 'bg-red-100 text-red-700' },
    no_tx_id:       { label: 'No Tx ID',         cls: 'bg-gray-100 text-gray-500' },
    not_applicable: { label: 'N/A',              cls: 'bg-gray-100 text-gray-500' },
  };
  const entry = map[status] ?? { label: status, cls: 'bg-gray-100 text-gray-600' };
  return <span className={`inline-block text-xs px-2 py-0.5 rounded-full font-medium whitespace-nowrap ${entry.cls}`}>{entry.label}</span>;
}


function KycBadge({ payout }: { payout: PayoutRecord }) {
  const kyc = payout.merchant_kyc;
  const paymentStatus = payout.payment_status || payout.status;

  // If a merchant_onboarding record exists, its status always takes precedence
  if (kyc) {
    if (kyc.status === 'verified') {
      return <span className="inline-flex items-center gap-1 text-xs text-blue-700 bg-blue-100 px-2 py-0.5 rounded-full font-medium"><ShieldCheck className="w-3 h-3" />KYC Verified – Settlement In Progress</span>;
    }
    if (kyc.status === 'submitted') {
      return <span className="inline-flex items-center gap-1 text-xs text-sky-700 bg-sky-100 px-2 py-0.5 rounded-full font-medium"><ShieldAlert className="w-3 h-3" />KYC In Review</span>;
    }
    if (kyc.status === 'rejected') {
      return <span className="inline-flex items-center gap-1 text-xs text-red-700 bg-red-100 px-2 py-0.5 rounded-full font-medium"><XCircle className="w-3 h-3" />KYC Rejected</span>;
    }
    // pending — link sent, merchant hasn't submitted yet
    return <span className="inline-flex items-center gap-1 text-xs text-amber-700 bg-amber-100 px-2 py-0.5 rounded-full font-medium"><ShieldAlert className="w-3 h-3" />KYC Pending</span>;
  }

  // No merchant_onboarding record
  if (!payout.kyc_required) {
    if (paymentStatus === 'settlement_pending') {
      return <span className="inline-flex items-center gap-1 text-xs text-blue-700 bg-blue-100 px-2 py-0.5 rounded-full font-medium"><CheckCircle className="w-3 h-3" />Settlement In Progress</span>;
    }
    return <span className="inline-flex items-center gap-1 text-xs text-green-700 bg-green-100 px-2 py-0.5 rounded-full font-medium"><CheckCircle className="w-3 h-3" />KYC Not Required</span>;
  }

  return <span className="inline-flex items-center gap-1 text-xs text-amber-700 bg-amber-100 px-2 py-0.5 rounded-full font-medium"><ShieldAlert className="w-3 h-3" />KYC Pending</span>;
}

const SETTLEMENT_OPTIONS = [
  { value: 'instant', label: 'Instant' },
  { value: 't+0', label: 'T+0 Day' },
  { value: 't+1', label: 'T+1 Day' },
  { value: 't+2', label: 'T+2 Days' },
  { value: 't+3', label: 'T+3 Days' },
  { value: 't+4', label: 'T+4 Days' },
  { value: 't+5', label: 'T+5 Days' },
];

function SettlementMultiSelect({ value, onChange }: { value: string[]; onChange: (v: string[]) => void }) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);

  useEffect(() => {
    function handleOutside(e: MouseEvent) {
      if (ref.current && !ref.current.contains(e.target as Node)) setOpen(false);
    }
    document.addEventListener('mousedown', handleOutside);
    return () => document.removeEventListener('mousedown', handleOutside);
  }, []);

  const toggle = (v: string) => {
    const next = value.includes(v) ? value.filter(x => x !== v) : [...value, v];
    onChange(next);
  };

  const label = value.length === 0
    ? 'All Settlement'
    : value.length === 1
      ? SETTLEMENT_OPTIONS.find(o => o.value === value[0])?.label ?? value[0]
      : `${value.length} settlement options selected`;

  return (
    <div ref={ref} className="relative">
      <button
        type="button"
        onClick={() => setOpen(o => !o)}
        className={`w-full flex items-center justify-between gap-2 border-2 rounded-xl text-sm px-3 py-2 bg-white focus:outline-none transition-all text-left ${open ? 'border-[#8c76f0] ring-2 ring-purple-100' : 'border-gray-300 hover:border-gray-400'}`}
      >
        <span className={`truncate ${value.length === 0 ? 'text-gray-500' : 'text-gray-900 font-medium'}`}>{label}</span>
        <ChevronDown className={`w-4 h-4 text-gray-400 flex-shrink-0 transition-transform ${open ? 'rotate-180' : ''}`} />
      </button>
      {open && (
        <div className="absolute z-50 top-full left-0 right-0 mt-1 bg-white border-2 border-gray-200 rounded-xl shadow-xl max-h-64 overflow-y-auto">
          <label className="flex items-center gap-2.5 px-3 py-2.5 hover:bg-gray-50 cursor-pointer border-b border-gray-100">
            <input type="checkbox" checked={value.length === 0} onChange={() => onChange([])} className="rounded accent-[#8c76f0] w-3.5 h-3.5" />
            <span className="text-sm text-gray-700 font-medium">All Settlement</span>
          </label>
          {SETTLEMENT_OPTIONS.map(o => (
            <label key={o.value} className="flex items-center gap-2.5 px-3 py-2 hover:bg-purple-50 cursor-pointer">
              <input type="checkbox" checked={value.includes(o.value)} onChange={() => toggle(o.value)} className="rounded accent-[#8c76f0] w-3.5 h-3.5" />
              <span className="text-sm text-gray-700">{o.label}</span>
            </label>
          ))}
        </div>
      )}
    </div>
  );
}

export default function ManualPayout() {
  const navigate = useNavigate();
  const { loading: permLoading, canEdit } = useAdminPermission('manual-payout');
  const [payouts, setPayouts] = useState<PayoutRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState('');
  const [searchTerm, setSearchTerm] = useState('');
  const [modal, setModal] = useState<ConfirmModalState>({ open: false, payout: null, action: 'confirm' });
  const [processing, setProcessing] = useState(false);
  const [modalError, setModalError] = useState('');
  const [modalSuccess, setModalSuccess] = useState('');

  const [payoutDate, setPayoutDate] = useState('');
  const [payoutRef, setPayoutRef] = useState('');
  const [payoutAmount, setPayoutAmount] = useState('');
  const [refundReason, setRefundReason] = useState('');
  const [refundId, setRefundId] = useState('');

  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(10);
  const [bulkOpen, setBulkOpen] = useState(false);
  const [axisExporting, setAxisExporting] = useState(false);
  const location = useLocation();
  const initialStatusFilter = (location.state as { statusFilter?: string } | null)?.statusFilter ?? '';
  const [statusFilter, setStatusFilter] = useState(initialStatusFilter);
  const [dateFrom, setDateFrom] = useState('');
  const [dateTo, setDateTo] = useState('');
  const [settlementFilters, setSettlementFilters] = useState<string[]>([]);

  const adminId = sessionStorage.getItem('adminId') ?? localStorage.getItem('adminId');

  useEffect(() => {
    if (!adminId) navigate('/admin/login');
  }, [adminId, navigate]);

  useEffect(() => {
    fetchPendingPayouts();
  }, []);

  const fetchPendingPayouts = async () => {
    setLoading(true);
    setError('');
    try {
      const res = await fetch(
        `${import.meta.env.VITE_SUPABASE_URL}/functions/v1/admin-get-pending-payouts`,
        {
          method: 'POST',
          headers: { Authorization: `Bearer ${import.meta.env.VITE_SUPABASE_ANON_KEY}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({ adminId }),
        }
      );
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Failed to fetch payouts');
      setPayouts(data.payouts || []);
      setPage(1);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to fetch payouts');
    } finally {
      setLoading(false);
    }
  };

  const openModal = (payout: PayoutRecord, action: 'confirm' | 'refund') => {
    // refund fields reset below via setRefundReason / setRefundId
    setModal({ open: true, payout, action });
    setPayoutDate(new Date().toISOString().split('T')[0]);
    setPayoutRef('');
    setPayoutAmount(String(payout.net_amount || payout.amount));
    setRefundReason('');
    setRefundId('');
    setModalError('');
    setModalSuccess('');
  };

  const closeModal = () => setModal({ open: false, payout: null, action: 'confirm' });

  const handleAxisBankExport = async () => {
    if (filtered.length === 0) return;
    setAxisExporting(true);
    setError('');
    try {
      const settingsRes = await fetch(
        `${import.meta.env.VITE_SUPABASE_URL}/functions/v1/admin-get-master-settings`,
        {
          method: 'POST',
          headers: { Authorization: `Bearer ${import.meta.env.VITE_SUPABASE_ANON_KEY}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({ adminId }),
        }
      );
      const settingsData = await settingsRes.json();
      if (!settingsRes.ok) throw new Error(settingsData.error || 'Failed to fetch master settings');
      const companyBankAccount = settingsData.settings?.bank_account_number;
      if (!companyBankAccount) throw new Error('Company bank account number is not configured in Master Settings.');

      const axisRows = filtered.map((p) => ({
        amount: p.net_amount || p.amount,
        beneficiaryName: p.beneficiary?.beneficiary_name || p.account_holder_name || '',
        beneficiaryAccountNumber: p.beneficiary?.account_number || p.account_number || '',
        beneficiaryIfsc: p.beneficiary?.ifsc_code || p.ifsc_code || '',
        paymentReference: p.payment_reference || p.payout_reference || '',
      }));

      await downloadAxisBankPayoutTemplate(axisRows, companyBankAccount);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Failed to generate Axis Bank payout file');
    } finally {
      setAxisExporting(false);
    }
  };

  const handleProcess = async () => {
    if (!modal.payout) return;
    if (modal.action === 'confirm' && (!payoutDate || !payoutRef || !payoutAmount)) {
      setModalError('All fields are required for confirmation');
      return;
    }
    if (modal.action === 'refund' && !refundId.trim()) {
      setModalError('Refund ID is required');
      return;
    }
    setProcessing(true);
    setModalError('');
    try {
      const res = await fetch(
        `${import.meta.env.VITE_SUPABASE_URL}/functions/v1/admin-process-manual-payout`,
        {
          method: 'POST',
          headers: { Authorization: `Bearer ${import.meta.env.VITE_SUPABASE_ANON_KEY}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({
            adminId,
            payoutId: modal.payout.is_payment_record ? null : modal.payout.id,
            paymentId: modal.payout.is_payment_record ? modal.payout.payment_id : null,
            is_payment_record: modal.payout.is_payment_record || false,
            action: modal.action,
            payout_date: payoutDate,
            payout_reference_number: payoutRef,
            payout_confirmed_amount: payoutAmount,
            refund_reason: refundReason,
            refund_id: modal.action === 'refund' ? refundId.trim() : undefined,
          }),
        }
      );
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Action failed');
      setModalSuccess(modal.action === 'confirm' ? 'Payout confirmed successfully' : 'Payout refunded successfully');
      setTimeout(() => { closeModal(); fetchPendingPayouts(); }, 1500);
    } catch (err) {
      setModalError(err instanceof Error ? err.message : 'Action failed');
    } finally {
      setProcessing(false);
    }
  };

  const filtered = payouts.filter(p => {
    const t = searchTerm.toLowerCase();
    const matchesSearch = !t ||
      p.payout_reference?.toLowerCase().includes(t) ||
      p.account_holder_name?.toLowerCase().includes(t) ||
      p.sender?.full_name?.toLowerCase().includes(t) ||
      p.sender?.email?.toLowerCase().includes(t) ||
      p.beneficiary?.beneficiary_name?.toLowerCase().includes(t) ||
      p.beneficiary?.ifsc_code?.toLowerCase().includes(t) ||
      p.payment_reference?.toLowerCase().includes(t);
    const rawStatus = p.payment_status || p.status;
    const matchesStatus = !statusFilter || rawStatus === statusFilter ||
      (statusFilter === 'processing' && rawStatus === 'pending') ||
      (statusFilter === 'settlement_pending' && rawStatus === 'settlement_in_progress');
    // Date From / Date To filter on the Expected Settlement Date shown in the
    // table (instant = transaction moment +2h; cycles = shifted date at 11 PM IST).
    let settlementMoment: number | null = null;
    if (p.expected_settlement_at) {
      settlementMoment = new Date(p.expected_settlement_at).getTime();
    } else if (p.expected_settlement_date) {
      settlementMoment = new Date(`${p.expected_settlement_date}T17:30:00.000Z`).getTime();
    }
    const matchesDateFrom = !dateFrom || (settlementMoment !== null && settlementMoment >= new Date(dateFrom + 'T00:00:00').getTime());
    const matchesDateTo = !dateTo || (settlementMoment !== null && settlementMoment <= new Date(dateTo + 'T23:59:59').getTime());
    const rawSettlement = (p.settlement_time || '').toLowerCase();
    const matchesSettlement = settlementFilters.length === 0 ||
      settlementFilters.some(v =>
        (v === 'instant' && (rawSettlement === 'instant' || rawSettlement === 't+0')) ||
        rawSettlement === v
      );
    return matchesSearch && matchesStatus && matchesDateFrom && matchesDateTo && matchesSettlement;
  });

  const { sortedData, sortConfig, handleSort } = useTableSort<PayoutRecord>(filtered, (p, key) => {
    switch (key) {
      case 'reference': return p.payment_reference || p.payout_reference;
      case 'gateway': return p.gateway?.gateway_name;
      case 'status': return p.payment_status || p.status;
      case 'cardLast4': return p.card_last_four;
      case 'nameOnCard': return p.name_on_card;
      case 'gatewaySettlement': return p.gateway_settlement_status;
      case 'sender': return p.sender?.full_name;
      case 'beneficiary': return p.beneficiary?.beneficiary_name;
      case 'beneficiaryContact': return p.beneficiary?.mobile || p.beneficiary?.email;
      case 'bankIfsc': return p.beneficiary?.ifsc_code;
      case 'amount': return Number(p.net_amount || p.amount);
      case 'payoutMode': return p.payout_mode;
      case 'settlement': return formatSettlementTime(p.settlement_time);
      case 'expectedSettlement': {
        if (p.expected_settlement_at) return new Date(p.expected_settlement_at).getTime();
        if (p.expected_settlement_date) return new Date(`${p.expected_settlement_date}T17:30:00.000Z`).getTime();
        return null;
      }
      case 'date': return new Date(p.created_at).getTime();
      default: return null;
    }
  });

  const totalPages = Math.max(1, Math.ceil(filtered.length / pageSize));
  const paginated = sortedData.slice((page - 1) * pageSize, page * pageSize);
  const onSort = (key: string) => { handleSort(key); setPage(1); };

  if (permLoading) return null;

  return (
    <AdminLayout>
      {/* Header */}
      <div className="mb-6">
        <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4">
          <div className="flex items-center gap-4">
            <div className="w-12 h-12 bg-gradient-to-br from-[#8c76f0] to-[#7c63e0] rounded-2xl flex items-center justify-center shadow-md flex-shrink-0">
              <Wallet className="w-6 h-6 text-white" />
            </div>
            <div>
              <h1 className="text-2xl font-bold text-gray-900">Manual Payout</h1>
              <p className="text-gray-500 text-sm mt-0.5">Manage pending payouts that require manual confirmation</p>
            </div>
          </div>
          <div className="flex items-center gap-2 flex-wrap">
            {canEdit && (
              <button
                onClick={() => setBulkOpen(true)}
                className="flex items-center gap-2 px-4 py-2 border-2 border-[#8c76f0] rounded-xl text-sm font-medium text-[#8c76f0] hover:bg-purple-50 transition-all"
              >
                <Upload className="w-4 h-4" />
                Bulk Update Payout
              </button>
            )}
            <button
              onClick={handleAxisBankExport}
              disabled={loading || filtered.length === 0 || axisExporting}
              className="flex items-center gap-2 px-4 py-2 border-2 border-blue-400 rounded-xl text-sm font-medium text-blue-600 hover:bg-blue-50 transition-all disabled:opacity-50"
            >
              {axisExporting ? <Loader2 className="w-4 h-4 animate-spin" /> : <Download className="w-4 h-4" />}
              Axis Bank Payout
            </button>
            <button
              onClick={() => downloadCSV(filtered)}
              disabled={loading || filtered.length === 0}
              className="flex items-center gap-2 px-4 py-2 border-2 border-gray-300 rounded-xl text-sm font-medium text-gray-600 hover:border-green-500 hover:bg-green-50 transition-all disabled:opacity-50"
            >
              <Download className="w-4 h-4" />
              CSV
            </button>
            <button
              onClick={fetchPendingPayouts}
              disabled={loading}
              className="flex items-center gap-2 px-4 py-2 border-2 border-gray-300 rounded-xl text-sm font-medium text-gray-600 hover:border-[#8c76f0] hover:bg-purple-50 transition-all disabled:opacity-50"
            >
              <RefreshCw className={`w-4 h-4 ${loading ? 'animate-spin' : ''}`} />
              Refresh
            </button>
          </div>
        </div>
      </div>

      {error && (
        <div className="mb-4 bg-red-50 border-2 border-red-300 rounded-xl px-5 py-4 flex items-start gap-3">
          <AlertCircle className="w-5 h-5 text-red-600 flex-shrink-0 mt-0.5" />
          <p className="text-sm text-red-800">{error}</p>
        </div>
      )}

      {/* Table card */}
      <div className="bg-white rounded-2xl border-2 border-gray-300 overflow-hidden">
        {/* Toolbar */}
        <div className="px-5 py-4 border-b border-gray-200 flex flex-col sm:flex-row sm:items-center gap-3">
          <div className="relative flex-1">
            <Search className="absolute left-3 top-1/2 -translate-y-1/2 w-4 h-4 text-gray-400" />
            <input
              type="text"
              placeholder="Search by name, reference, IFSC, email..."
              value={searchTerm}
              onChange={e => { setSearchTerm(e.target.value); setPage(1); }}
              className="w-full pl-9 pr-4 py-2.5 border-2 border-gray-300 rounded-xl text-sm focus:border-[#8c76f0] focus:ring-2 focus:ring-purple-100 focus:outline-none transition-all"
            />
          </div>
          <div className="flex items-center gap-3 flex-wrap">
            <div className="flex items-center gap-2">
              <Filter className="w-4 h-4 text-gray-400" />
              <select
                value={statusFilter}
                onChange={e => { setStatusFilter(e.target.value); setPage(1); }}
                className="border-2 border-gray-300 rounded-xl px-3 py-2 focus:border-[#8c76f0] focus:outline-none bg-white text-sm text-gray-700"
              >
                <option value="">All Statuses</option>
                <option value="processing">Processing</option>
                <option value="settlement_pending">Settlement In Progress</option>
                <option value="kyc_pending">Merchant Onboarding Required</option>
                <option value="merchant_kyc_review">Merchant KYC Pending</option>
                <option value="card_verification_pending">Card Verification Pending</option>
                <option value="card_verification_failed">Card Verification Failed</option>
                <option value="merchant_kyc_failed">Merchant KYC Failed</option>
                <option value="on_hold">On Hold</option>
                <option value="failed">Failed</option>
                <option value="refund_pending">To Be Refunded</option>
              </select>
            </div>
            <div className="flex items-center gap-2 w-full sm:w-52">
              <SettlementMultiSelect value={settlementFilters} onChange={v => { setSettlementFilters(v); setPage(1); }} />
            </div>
            <div className="flex items-center gap-1.5">
              <input
                type="date"
                value={dateFrom}
                onChange={e => { setDateFrom(e.target.value); setPage(1); }}
                className="border-2 border-gray-300 rounded-xl px-2.5 py-2 focus:border-[#8c76f0] focus:outline-none bg-white text-sm text-gray-700"
                title="From expected settlement date"
              />
              <span className="text-gray-400 text-xs">to</span>
              <input
                type="date"
                value={dateTo}
                onChange={e => { setDateTo(e.target.value); setPage(1); }}
                className="border-2 border-gray-300 rounded-xl px-2.5 py-2 focus:border-[#8c76f0] focus:outline-none bg-white text-sm text-gray-700"
                title="To expected settlement date"
              />
            </div>
            <p className="text-sm text-gray-500 whitespace-nowrap">
              <span className="font-semibold text-gray-800">{filtered.length}</span> pending payout{filtered.length !== 1 ? 's' : ''}
            </p>
            <div className="flex items-center gap-2 text-sm text-gray-600">
              <span className="text-xs text-gray-500 whitespace-nowrap">Rows:</span>
              <select
                value={pageSize}
                onChange={e => { setPageSize(Number(e.target.value)); setPage(1); }}
                className="border-2 border-gray-300 rounded-xl px-2 py-1.5 focus:border-[#8c76f0] focus:outline-none bg-white text-sm"
              >
                {PAGE_SIZE_OPTIONS.map(n => <option key={n} value={n}>{n}</option>)}
              </select>
            </div>
          </div>
        </div>

        {loading ? (
          <div className="flex flex-col items-center justify-center py-16">
            <Loader2 className="w-10 h-10 text-[#8c76f0] animate-spin mb-3" />
            <p className="text-gray-500 text-sm">Loading pending payouts...</p>
          </div>
        ) : filtered.length === 0 ? (
          <div className="flex flex-col items-center justify-center py-16">
            <div className="w-14 h-14 bg-purple-50 rounded-full flex items-center justify-center mb-4">
              <Wallet className="w-7 h-7 text-[#8c76f0]" />
            </div>
            <p className="text-gray-700 font-semibold">No pending payouts</p>
            <p className="text-sm text-gray-400 mt-1">
              {searchTerm ? 'Try adjusting your search' : 'All manual payouts have been processed'}
            </p>
          </div>
        ) : (
          <>
            <div className="overflow-x-auto">
              <table className="w-full text-sm">
                <thead className="bg-gray-50 border-b border-gray-200">
                  <tr>
                    <SortableTh label="Reference" sortKey="reference" sortConfig={sortConfig} onSort={onSort} className="px-4 py-3 text-left text-xs font-semibold text-gray-600 uppercase tracking-wider whitespace-nowrap" />
                    <SortableTh label="Gateway" sortKey="gateway" sortConfig={sortConfig} onSort={onSort} className="px-4 py-3 text-left text-xs font-semibold text-gray-600 uppercase tracking-wider whitespace-nowrap" />
                    <SortableTh label="Status" sortKey="status" sortConfig={sortConfig} onSort={onSort} className="px-4 py-3 text-left text-xs font-semibold text-gray-600 uppercase tracking-wider whitespace-nowrap" />
                    <SortableTh label="Card Last 4" sortKey="cardLast4" sortConfig={sortConfig} onSort={onSort} className="px-4 py-3 text-left text-xs font-semibold text-gray-600 uppercase tracking-wider whitespace-nowrap" />
                    <th className="px-4 py-3 text-left text-xs font-semibold text-gray-600 uppercase tracking-wider whitespace-nowrap">Name on Card</th>
                    <SortableTh label="Gateway Sttlmt" sortKey="gatewaySettlement" sortConfig={sortConfig} onSort={onSort} className="px-4 py-3 text-left text-xs font-semibold text-gray-600 uppercase tracking-wider whitespace-nowrap" />
                    <SortableTh label="Sender" sortKey="sender" sortConfig={sortConfig} onSort={onSort} className="px-4 py-3 text-left text-xs font-semibold text-gray-600 uppercase tracking-wider whitespace-nowrap" />
                    <SortableTh label="Beneficiary" sortKey="beneficiary" sortConfig={sortConfig} onSort={onSort} className="px-4 py-3 text-left text-xs font-semibold text-gray-600 uppercase tracking-wider whitespace-nowrap" />
                    <SortableTh label="Beneficiary Contact" sortKey="beneficiaryContact" sortConfig={sortConfig} onSort={onSort} className="px-4 py-3 text-left text-xs font-semibold text-gray-600 uppercase tracking-wider whitespace-nowrap" />
                    <SortableTh label="Bank / IFSC" sortKey="bankIfsc" sortConfig={sortConfig} onSort={onSort} className="px-4 py-3 text-left text-xs font-semibold text-gray-600 uppercase tracking-wider whitespace-nowrap" />
                    <SortableTh label="Amount" sortKey="amount" sortConfig={sortConfig} onSort={onSort} className="px-4 py-3 text-left text-xs font-semibold text-gray-600 uppercase tracking-wider whitespace-nowrap" />
                    <SortableTh label="Payout Mode" sortKey="payoutMode" sortConfig={sortConfig} onSort={onSort} className="px-4 py-3 text-left text-xs font-semibold text-gray-600 uppercase tracking-wider whitespace-nowrap" />
                    <SortableTh label="Settlement" sortKey="settlement" sortConfig={sortConfig} onSort={onSort} className="px-4 py-3 text-left text-xs font-semibold text-gray-600 uppercase tracking-wider whitespace-nowrap" />
                    <SortableTh label="Expected Settlement" sortKey="expectedSettlement" sortConfig={sortConfig} onSort={onSort} className="px-4 py-3 text-left text-xs font-semibold text-gray-600 uppercase tracking-wider whitespace-nowrap" />
                    <SortableTh label="Date" sortKey="date" sortConfig={sortConfig} onSort={onSort} className="px-4 py-3 text-left text-xs font-semibold text-gray-600 uppercase tracking-wider whitespace-nowrap" />
                    <th className="px-4 py-3 text-left text-xs font-semibold text-gray-600 uppercase tracking-wider whitespace-nowrap">KYC</th>
                    <th className="px-4 py-3 text-left text-xs font-semibold text-gray-600 uppercase tracking-wider whitespace-nowrap">Remark</th>
                    <th className="px-4 py-3 text-left text-xs font-semibold text-gray-600 uppercase tracking-wider whitespace-nowrap">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100">
                  {paginated.map(payout => (
                    <tr key={payout.id} className="hover:bg-purple-50/30 transition-colors">
                      <td className="px-4 py-3">
                        <span className="font-mono text-xs font-semibold text-[#8c76f0]">
                          {payout.payment_reference || payout.payout_reference || '—'}
                        </span>
                      </td>
                      <td className="px-4 py-3">
                        <span className="text-xs text-gray-700">{payout.gateway?.gateway_name || '—'}</span>
                      </td>
                      <td className="px-4 py-3">
                        {(() => {
                          const s = payout.payment_status || payout.status;
                          return <span className={`inline-block text-xs px-2 py-0.5 rounded-full font-medium ${statusBadgeClass(s)}`}>{formatStatus(s)}</span>;
                        })()}
                      </td>
                      <td className="px-4 py-3">
                        {payout.card_last_four
                          ? <span className="font-mono text-xs text-gray-700">•••• {payout.card_last_four}</span>
                          : <span className="text-xs text-gray-400">—</span>}
                      </td>
                      <td className="px-4 py-3">
                        <p className="text-gray-700 text-xs truncate max-w-[110px]">{payout.name_on_card || '—'}</p>
                      </td>
                      <td className="px-4 py-3">
                        <GatewaySettlementBadge status={payout.gateway_settlement_status} />
                      </td>
                      <td className="px-4 py-3">
                        {payout.sender ? (
                          <>
                            <p className="font-medium text-gray-900">{payout.sender.full_name}</p>
                            <p className="text-xs text-gray-500">{payout.sender.email}</p>
                            {payout.sender.mobile && <p className="text-xs text-gray-400">{payout.sender.mobile}</p>}
                          </>
                        ) : <span className="text-gray-400">—</span>}
                      </td>
                      <td className="px-4 py-3">
                        <p className="font-medium text-gray-900">{payout.beneficiary?.beneficiary_name || payout.account_holder_name || '—'}</p>
                        <p className="text-xs text-gray-500">{payout.beneficiary?.bank_name || payout.bank_name || ''}</p>
                      </td>
                      <td className="px-4 py-3">
                        {(payout.beneficiary?.mobile || payout.beneficiary?.email) ? (
                          <>
                            {payout.beneficiary?.mobile && <p className="text-xs text-gray-700">{payout.beneficiary.mobile}</p>}
                            {payout.beneficiary?.email && <p className="text-xs text-gray-500">{payout.beneficiary.email}</p>}
                          </>
                        ) : <span className="text-gray-400 text-xs">—</span>}
                      </td>
                      <td className="px-4 py-3">
                        <p className="font-mono text-xs text-gray-700">{payout.beneficiary?.account_number || payout.account_number || '—'}</p>
                        <p className="font-mono text-xs text-gray-400 mt-0.5">{payout.beneficiary?.ifsc_code || payout.ifsc_code || '—'}</p>
                      </td>
                      <td className="px-4 py-3 whitespace-nowrap">
                        <span className="font-bold text-gray-900">₹{fmtAmt(payout.net_amount || payout.amount)}</span>
                      </td>
                      <td className="px-4 py-3">
                        <span className="text-xs text-gray-600 whitespace-nowrap">{formatPayoutMode(payout.payout_mode)}</span>
                      </td>
                      <td className="px-4 py-3">
                        <span className="text-xs text-gray-600 whitespace-nowrap">{formatSettlementTime(payout.settlement_time)}</span>
                      </td>
                      <td className="px-4 py-3">
                        <span className="text-xs text-gray-600 whitespace-nowrap">{payout.expected_settlement_date && !['failed', 'cancelled'].includes(payout.payment_status || payout.status) ? fmtSettlementMoment(payout.expected_settlement_at || payout.expected_settlement_date) : '—'}</span>
                      </td>
                      <td className="px-4 py-3 text-xs text-gray-500 whitespace-nowrap">{fmtDate(payout.created_at)}</td>
                      <td className="px-4 py-3">
                        <KycBadge payout={payout} />
                      </td>
                      <td className="px-4 py-3">
                        <div className="flex flex-col gap-1">
                          {payout.is_payment_record && (
                            <span className="text-xs bg-amber-100 text-amber-700 px-2 py-0.5 rounded-full font-medium w-fit whitespace-nowrap">Payout Not Yet Created</span>
                          )}
                          {payout.auto_payout_failed && (
                            <span className="text-xs bg-red-100 text-red-700 px-2 py-0.5 rounded-full font-medium w-fit whitespace-nowrap">Auto Payout Failed</span>
                          )}
                          {!payout.is_payment_record && !payout.auto_payout_failed && (
                            <span className="text-xs text-gray-400">—</span>
                          )}
                        </div>
                      </td>
                      <td className="px-4 py-3">
                        <div className="flex items-center gap-2">
                          {canEdit && (
                          <button
                            onClick={() => openModal(payout, 'confirm')}
                            className="flex items-center gap-1 px-3 py-1.5 bg-green-600 text-white rounded-lg text-xs font-semibold hover:bg-green-700 transition-colors"
                          >
                            <CheckCircle className="w-3.5 h-3.5" />Confirm
                          </button>
                          )}
                          {canEdit && (
                          <button
                            onClick={() => openModal(payout, 'refund')}
                            className="flex items-center gap-1 px-3 py-1.5 bg-red-600 text-white rounded-lg text-xs font-semibold hover:bg-red-700 transition-colors"
                          >
                            <XCircle className="w-3.5 h-3.5" />Refund
                          </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {totalPages > 1 && (
              <div className="px-5 py-4 border-t border-gray-200 flex items-center justify-between flex-wrap gap-3">
                <p className="text-sm text-gray-500">
                  Showing {(page - 1) * pageSize + 1}–{Math.min(page * pageSize, filtered.length)} of {filtered.length}
                </p>
                <div className="flex items-center gap-1.5">
                  <button
                    onClick={() => setPage(p => Math.max(1, p - 1))}
                    disabled={page === 1}
                    className="p-2 rounded-xl border-2 border-gray-300 text-gray-600 hover:border-[#8c76f0] hover:bg-purple-50 disabled:opacity-40 transition-all"
                  >
                    <ChevronLeft className="w-4 h-4" />
                  </button>
                  {Array.from({ length: Math.min(totalPages, 7) }, (_, i) => {
                    const pg = totalPages <= 7 ? i + 1 : page <= 4 ? i + 1 : page >= totalPages - 3 ? totalPages - 6 + i : page - 3 + i;
                    return (
                      <button
                        key={pg}
                        onClick={() => setPage(pg)}
                        className={`w-9 h-9 rounded-xl text-sm font-medium transition-all ${pg === page ? 'bg-[#8c76f0] text-white border-2 border-[#8c76f0]' : 'border-2 border-gray-300 text-gray-600 hover:border-[#8c76f0] hover:bg-purple-50'}`}
                      >
                        {pg}
                      </button>
                    );
                  })}
                  <button
                    onClick={() => setPage(p => Math.min(totalPages, p + 1))}
                    disabled={page === totalPages}
                    className="p-2 rounded-xl border-2 border-gray-300 text-gray-600 hover:border-[#8c76f0] hover:bg-purple-50 disabled:opacity-40 transition-all"
                  >
                    <ChevronRight className="w-4 h-4" />
                  </button>
                </div>
              </div>
            )}
          </>
        )}
      </div>

      {/* Confirm / Refund Modal */}
      {modal.open && modal.payout && (
        <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50 p-4">
          <div className="bg-white rounded-2xl w-full max-w-lg shadow-2xl overflow-hidden max-h-[90vh] flex flex-col">
            <div className={`px-6 py-5 flex items-center justify-between ${modal.action === 'confirm' ? 'bg-gradient-to-r from-[#8c76f0] to-[#7c63e0]' : 'bg-gradient-to-r from-red-500 to-red-600'}`}>
              <div className="flex items-center gap-3">
                <div className="w-10 h-10 bg-white/20 rounded-xl flex items-center justify-center">
                  {modal.action === 'confirm' ? <CheckCircle className="w-5 h-5 text-white" /> : <XCircle className="w-5 h-5 text-white" />}
                </div>
                <h2 className="text-xl font-bold text-white">
                  {modal.action === 'confirm' ? 'Confirm Payout' : 'Refund Payout'}
                </h2>
              </div>
              <button onClick={closeModal} className="p-2 text-white/80 hover:text-white hover:bg-white/20 rounded-lg transition-colors">
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-6 space-y-4 overflow-y-auto flex-1">
              {modalSuccess && (
                <div className="bg-green-50 border border-green-200 rounded-xl px-4 py-3 flex items-center gap-2">
                  <CheckCircle className="w-4 h-4 text-green-600 flex-shrink-0" />
                  <p className="text-sm text-green-700 font-medium">{modalSuccess}</p>
                </div>
              )}
              {modalError && (
                <div className="bg-red-50 border border-red-200 rounded-xl px-4 py-3 flex items-start gap-2">
                  <AlertCircle className="w-4 h-4 text-red-600 mt-0.5 flex-shrink-0" />
                  <p className="text-sm text-red-700">{modalError}</p>
                </div>
              )}

              {/* Summary */}
              <div className="bg-gray-50 rounded-xl p-4 border border-gray-200 space-y-2">
                {/* Sender */}
                <div className="flex justify-between text-sm">
                  <span className="text-gray-500 flex items-center gap-1"><User className="w-3.5 h-3.5" />Sender</span>
                  <span className="font-medium text-gray-900">{modal.payout.sender?.full_name || '—'}</span>
                </div>
                <div className="flex justify-between text-sm">
                  <span className="text-gray-500 pl-5">Email</span>
                  <span className="text-gray-700">{modal.payout.sender?.email || '—'}</span>
                </div>
                {modal.payout.sender?.mobile && (
                  <div className="flex justify-between text-sm">
                    <span className="text-gray-500 pl-5">Mobile</span>
                    <span className="text-gray-700">{modal.payout.sender.mobile}</span>
                  </div>
                )}

                {/* Beneficiary */}
                <div className="border-t border-gray-200 pt-2 flex justify-between text-sm">
                  <span className="text-gray-500 flex items-center gap-1"><Building className="w-3.5 h-3.5" />Beneficiary</span>
                  <span className="font-medium text-gray-900">{modal.payout.beneficiary?.beneficiary_name || modal.payout.account_holder_name || '—'}</span>
                </div>
                <div className="flex justify-between text-sm">
                  <span className="text-gray-500 pl-5">Bank</span>
                  <span className="text-gray-700">{modal.payout.beneficiary?.bank_name || modal.payout.bank_name || '—'}</span>
                </div>
                <div className="flex justify-between text-sm">
                  <span className="text-gray-500 pl-5">Account</span>
                  <span className="font-mono text-gray-900 text-xs">{modal.payout.beneficiary?.account_number || modal.payout.account_number || '—'}</span>
                </div>
                <div className="flex justify-between text-sm">
                  <span className="text-gray-500 pl-5">IFSC</span>
                  <span className="font-mono text-gray-900 text-xs">{modal.payout.beneficiary?.ifsc_code || modal.payout.ifsc_code || '—'}</span>
                </div>

                {/* Gateway transaction details */}
                <div className="border-t border-gray-200 pt-2 space-y-2">
                  <p className="text-xs font-semibold text-gray-500 uppercase tracking-wide">Payment Gateway Details</p>
                  {modal.payout.payment_reference && (
                    <div className="flex justify-between text-sm">
                      <span className="text-gray-500">Reference</span>
                      <span className="font-mono text-xs font-semibold text-green-700">{modal.payout.payment_reference}</span>
                    </div>
                  )}
                  {modal.payout.gateway?.gateway_name && (
                    <div className="flex justify-between text-sm">
                      <span className="text-gray-500">Gateway</span>
                      <span className="font-medium text-gray-900">{modal.payout.gateway.gateway_name}</span>
                    </div>
                  )}
                  {modal.payout.gateway_transaction_id && (
                    <div className="flex justify-between text-sm">
                      <span className="text-gray-500">Gateway Tx ID</span>
                      <span className="font-mono text-gray-700 text-xs break-all text-right max-w-[200px]">{modal.payout.gateway_transaction_id}</span>
                    </div>
                  )}
                  {modal.payout.card_type && (
                    <div className="flex justify-between text-sm">
                      <span className="text-gray-500">Payment Option</span>
                      <span className="text-gray-700">{modal.payout.card_type}</span>
                    </div>
                  )}
                  {modal.payout.gateway_environment && (
                    <div className="flex justify-between text-sm">
                      <span className="text-gray-500">Environment</span>
                      <span className="text-gray-700 capitalize">{modal.payout.gateway_environment}</span>
                    </div>
                  )}
                  <div className="flex justify-between text-sm">
                    <span className="text-gray-500">Base Amount</span>
                    <span className="text-gray-700">₹{fmtAmt(modal.payout.amount)}</span>
                  </div>
                  {(modal.payout.charges != null || modal.payout.gst != null) && (
                    <div className="flex justify-between text-sm">
                      <span className="text-gray-500">Charges + GST</span>
                      <span className="text-gray-700">
                        ₹{fmtAmt(modal.payout.charges || 0)} + ₹{fmtAmt(modal.payout.gst || 0)}
                      </span>
                    </div>
                  )}
                </div>

                <div className="border-t border-gray-200 pt-2 flex justify-between text-sm">
                  <span className="text-gray-600 font-semibold">Net Payout Amount</span>
                  <span className="font-bold text-gray-900">₹{fmtAmt(modal.payout.net_amount || modal.payout.amount)}</span>
                </div>
              </div>

              {modal.action === 'confirm' ? (
                <div className="space-y-3">
                  <div>
                    <label className="block text-sm font-medium text-gray-700 mb-1.5 flex items-center gap-1">
                      <Calendar className="w-3.5 h-3.5" />Payout Date <span className="text-red-500">*</span>
                    </label>
                    <input
                      type="date"
                      value={payoutDate}
                      onChange={e => setPayoutDate(e.target.value)}
                      className="w-full px-4 py-2.5 border-2 border-gray-300 rounded-xl focus:border-[#8c76f0] focus:ring-2 focus:ring-purple-100 outline-none transition-all text-sm"
                    />
                  </div>
                  <div>
                    <label className="block text-sm font-medium text-gray-700 mb-1.5 flex items-center gap-1">
                      <Hash className="w-3.5 h-3.5" />UTR / Reference Number <span className="text-red-500">*</span>
                    </label>
                    <input
                      type="text"
                      value={payoutRef}
                      onChange={e => setPayoutRef(e.target.value)}
                      placeholder="Bank UTR or transaction reference"
                      className="w-full px-4 py-2.5 border-2 border-gray-300 rounded-xl focus:border-[#8c76f0] focus:ring-2 focus:ring-purple-100 outline-none transition-all text-sm"
                    />
                  </div>
                  <div>
                    <label className="block text-sm font-medium text-gray-700 mb-1.5 flex items-center gap-1">
                      <IndianRupee className="w-3.5 h-3.5" />Confirmed Amount <span className="text-red-500">*</span>
                    </label>
                    <input
                      type="number"
                      value={payoutAmount}
                      onChange={e => setPayoutAmount(e.target.value)}
                      step="0.01"
                      className="w-full px-4 py-2.5 border-2 border-gray-300 rounded-xl focus:border-[#8c76f0] focus:ring-2 focus:ring-purple-100 outline-none transition-all text-sm"
                    />
                  </div>
                </div>
              ) : (
                <div className="space-y-3">
                  <div>
                    <label className="block text-sm font-medium text-gray-700 mb-1.5">Refund ID <span className="text-red-500">*</span></label>
                    <input
                      type="text"
                      value={refundId}
                      onChange={e => { setRefundId(e.target.value); setModalError(''); }}
                      placeholder="Enter the refund ID from the payment gateway"
                      className="w-full px-4 py-2.5 border-2 border-gray-300 rounded-xl font-mono text-sm focus:border-red-400 focus:ring-2 focus:ring-red-100 outline-none transition-all"
                    />
                    <p className="text-xs text-gray-400 mt-1.5">Paste the refund ID after initiating the refund in the gateway dashboard.</p>
                  </div>
                  <div>
                    <label className="block text-sm font-medium text-gray-700 mb-1.5">Refund Reason</label>
                    <textarea
                      value={refundReason}
                      onChange={e => setRefundReason(e.target.value)}
                      rows={3}
                      placeholder="Optional reason for refund..."
                      className="w-full px-4 py-2.5 border-2 border-gray-300 rounded-xl focus:border-red-400 focus:ring-2 focus:ring-red-100 outline-none transition-all text-sm resize-none"
                    />
                  </div>
                  <div className="bg-amber-50 border border-amber-200 rounded-xl px-4 py-3">
                    <p className="text-xs text-amber-700 font-medium">The refund must be initiated manually in the gateway dashboard. Submitting this form only records it here — the payout will be marked as Refunded. This cannot be undone.</p>
                  </div>
                </div>
              )}

            </div>

            <div className="flex items-center gap-3 px-6 py-4 border-t border-gray-100 flex-shrink-0">
              <button
                onClick={closeModal}
                disabled={processing}
                className="flex-1 px-4 py-2.5 border-2 border-gray-300 text-gray-700 rounded-xl font-medium text-sm hover:border-gray-400 hover:bg-gray-50 transition-all disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                onClick={handleProcess}
                disabled={processing || !!modalSuccess}
                className={`flex-1 flex items-center justify-center gap-2 px-4 py-2.5 rounded-xl font-semibold text-sm text-white transition-opacity disabled:opacity-50 ${
                  modal.action === 'confirm'
                    ? 'bg-gradient-to-r from-[#8c76f0] to-[#7c63e0] hover:opacity-90'
                    : 'bg-gradient-to-r from-red-500 to-red-600 hover:opacity-90'
                }`}
              >
                {processing ? (
                  <Loader2 className="w-4 h-4 animate-spin" />
                ) : modal.action === 'confirm' ? (
                  <><CheckCircle className="w-4 h-4" />Confirm Payout</>
                ) : (
                  <><XCircle className="w-4 h-4" />Mark as Refunded</>
                )}
              </button>
            </div>
          </div>
        </div>
      )}
      {/* Bulk Payout Modal */}
      {bulkOpen && adminId && (
        <BulkPayoutModal
          adminId={adminId}
          onClose={() => setBulkOpen(false)}
          onSuccess={fetchPendingPayouts}
        />
      )}
    </AdminLayout>
  );
}
