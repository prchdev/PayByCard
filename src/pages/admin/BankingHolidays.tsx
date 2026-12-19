import { useState, useEffect, useRef, useCallback } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  CalendarClock,
  Save,
  AlertCircle,
  CheckCircle,
  Loader2,
  Download,
  Upload,
  Trash2,
  Pencil,
  X,
  ChevronLeft,
  ChevronRight,
  CalendarDays,
  FileSpreadsheet,
} from 'lucide-react';
import * as XLSX from 'xlsx';
import AdminLayout from './AdminLayout';
import { useAdminPermission } from './useAdminPermission';
import { useTableSort, SortableTh } from './TableSort';

interface HolidayRecord {
  id: string;
  date: string;
  purpose: string;
  createdAt?: string | null;
  updatedAt?: string | null;
}

const inputCls = "w-full px-4 py-2.5 border-2 border-gray-300 rounded-xl focus:border-[#8c76f0] focus:ring-4 focus:ring-purple-50 outline-none transition-all";

const PAGE_SIZE_OPTIONS = [10, 25, 50];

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

function fmtDt(iso: string | null | undefined) {
  if (!iso) return '—';
  return new Date(iso).toLocaleString('en-IN', {
    day: '2-digit', month: 'short', year: 'numeric',
    hour: '2-digit', minute: '2-digit', hour12: true,
  });
}

export default function BankingHolidays() {
  const navigate = useNavigate();
  const adminId = sessionStorage.getItem('adminId');
  const { loading: permLoading, canEdit } = useAdminPermission('banking-holidays');

  useEffect(() => {
    if (!adminId) navigate('/admin/login');
  }, [adminId, navigate]);

  const [holidays, setHolidays] = useState<HolidayRecord[]>([]);
  const [loading, setLoading] = useState(true);
  const [saving, setSaving] = useState(false);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [message, setMessage] = useState<{ type: 'success' | 'error'; text: string } | null>(null);

  // Add / edit form state
  const [showForm, setShowForm] = useState(false);
  const [editingId, setEditingId] = useState<string | null>(null);
  const [formDate, setFormDate] = useState('');
  const [formPurpose, setFormPurpose] = useState('');

  // Excel upload state
  const fileInputRef = useRef<HTMLInputElement>(null);
  const [importing, setImporting] = useState(false);

  // Paging (client-side; the list endpoint returns all holidays)
  const [page, setPage] = useState(1);
  const [pageSize, setPageSize] = useState(10);
  const { sortedData: sortedHolidays, sortConfig, handleSort } = useTableSort<HolidayRecord>(
    holidays,
    (h, key) => {
      if (key === 'date') return h.date;
      if (key === 'purpose') return h.purpose;
      if (key === 'lastUpdated') return h.updatedAt || h.createdAt || '';
      return null;
    }
  );
  const onSort = (key: string) => {
    handleSort(key);
    setPage(1);
  };
  const totalRows = holidays.length;
  const totalPages = Math.max(1, Math.ceil(totalRows / pageSize));
  const safePage = Math.min(page, totalPages);
  const pagedHolidays = sortedHolidays.slice((safePage - 1) * pageSize, safePage * pageSize);
  const rangeStart = totalRows === 0 ? 0 : (safePage - 1) * pageSize + 1;
  const rangeEnd = Math.min(safePage * pageSize, totalRows);

  const callSave = useCallback(async (payload: Record<string, unknown>) => {
    const response = await fetch(
      `${import.meta.env.VITE_SUPABASE_URL}/functions/v1/admin-save-banking-holidays`,
      {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${import.meta.env.VITE_SUPABASE_ANON_KEY}`,
          'Content-Type': 'application/json',
          'x-pbc-admin-session': sessionStorage.getItem('pbc_admin_session') || localStorage.getItem('pbc_admin_session') || '',
        },
        body: JSON.stringify({ adminId, ...payload }),
      }
    );
    return response.json();
  }, [adminId]);

  const fetchHolidays = useCallback(async () => {
    try {
      const response = await fetch(
        `${import.meta.env.VITE_SUPABASE_URL}/functions/v1/admin-get-banking-holidays`,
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
        setHolidays(data.holidays || []);
      } else {
        setMessage({ type: 'error', text: data.error || 'Failed to load banking holidays' });
      }
    } catch {
      setMessage({ type: 'error', text: 'An error occurred while loading banking holidays' });
    } finally {
      setLoading(false);
    }
  }, [adminId]);

  useEffect(() => {
    fetchHolidays();
  }, [fetchHolidays]);

  const openAdd = () => {
    setEditingId(null);
    setFormDate('');
    setFormPurpose('');
    setShowForm(true);
    setMessage(null);
  };

  const openEdit = (h: HolidayRecord) => {
    setEditingId(h.id);
    setFormDate(h.date);
    setFormPurpose(h.purpose);
    setShowForm(true);
    setMessage(null);
  };

  const handleSaveHoliday = async () => {
    if (!formDate || !formPurpose.trim()) {
      setMessage({ type: 'error', text: 'Please provide both a date and the purpose of the holiday.' });
      return;
    }
    setSaving(true);
    setMessage(null);
    try {
      const data = await callSave({ action: 'upsert', holiday: { date: formDate, purpose: formPurpose } });
      if (data.success) {
        setMessage({ type: 'success', text: editingId ? 'Holiday updated successfully' : 'Holiday added successfully' });
        setShowForm(false);
        setPage(1);
        fetchHolidays();
      } else {
        setMessage({ type: 'error', text: data.error || 'Failed to save the holiday' });
      }
    } catch {
      setMessage({ type: 'error', text: 'An error occurred while saving the holiday' });
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (h: HolidayRecord) => {
    if (!canEdit) return;
    if (!window.confirm(`Delete the holiday on ${h.date} (${h.purpose})? This cannot be undone.`)) return;
    setDeletingId(h.id);
    setMessage(null);
    try {
      const data = await callSave({ action: 'delete', id: h.id });
      if (data.success) {
        setMessage({ type: 'success', text: 'Holiday deleted successfully' });
        setPage(1);
        fetchHolidays();
      } else {
        setMessage({ type: 'error', text: data.error || 'Failed to delete the holiday' });
      }
    } catch {
      setMessage({ type: 'error', text: 'An error occurred while deleting the holiday' });
    } finally {
      setDeletingId(null);
    }
  };

  const downloadTemplate = () => {
    const rows = [
      { 'Date': '2026-01-26', 'Purpose of Holiday': 'Republic Day' },
      { 'Date': '2026-03-04', 'Purpose of Holiday': 'Holi' },
      { 'Date': '2026-08-15', 'Purpose of Holiday': 'Independence Day' },
    ];
    const ws = XLSX.utils.json_to_sheet(rows, { header: ['Date', 'Purpose of Holiday'] });
    ws['!cols'] = [{ wch: 14 }, { wch: 40 }];
    const wb = XLSX.utils.book_new();
    XLSX.utils.book_append_sheet(wb, ws, 'Banking Holidays');
    XLSX.writeFile(wb, 'banking-holidays-template.xlsx');
  };

  const handleFile = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;
    if (!/\.(xlsx|xls)$/i.test(file.name)) {
      setMessage({ type: 'error', text: 'Please upload a valid Excel file (.xlsx).' });
      return;
    }
    const reader = new FileReader();
    reader.onload = (ev) => {
      try {
        const data = new Uint8Array(ev.target?.result as ArrayBuffer);
        const wb = XLSX.read(data, { type: 'array' });
        const ws = wb.Sheets[wb.SheetNames[0]];
        const jsonRows = XLSX.utils.sheet_to_json<Record<string, unknown>>(ws, { defval: '' });
        const parsed: Array<{ date: string; purpose: string }> = [];
        const invalid: string[] = [];
        jsonRows.forEach((row, idx) => {
          // Accept either "yyyy-mm-dd" strings or Excel serial dates.
          let dateStr = '';
          const rawDate = row['Date'];
          if (typeof rawDate === 'string' && /^\d{4}-\d{2}-\d{2}$/.test(rawDate.trim())) {
            dateStr = rawDate.trim();
          } else if (typeof rawDate === 'number' && rawDate > 20000 && rawDate < 60000) {
            const d = XLSX.SSF.parse_date_code(rawDate);
            if (d) {
              dateStr = `${d.y}-${String(d.m).padStart(2, '0')}-${String(d.d).padStart(2, '0')}`;
            }
          }
          const purpose = String(row['Purpose of Holiday'] ?? row['Purpose'] ?? '').trim();
          if (dateStr && purpose) {
            parsed.push({ date: dateStr, purpose });
          } else {
            invalid.push(`Row ${idx + 2}`);
          }
        });
        if (parsed.length === 0) {
          setMessage({ type: 'error', text: 'No valid rows found. Use the template: "Date" (yyyy-mm-dd) and "Purpose of Holiday" columns.' });
          return;
        }
        if (invalid.length > 0) {
          setMessage({ type: 'error', text: `Skipped invalid rows (${invalid.slice(0, 5).join(', ')}${invalid.length > 5 ? '…' : ''}). Fix them and re-upload if needed.` });
        }
        setImporting(true);
        callSave({ action: 'bulk', holidays: parsed })
          .then((data) => {
            if (data.success) {
              setMessage({ type: 'success', text: `${data.imported} holiday${data.imported === 1 ? '' : 's'} imported successfully.` });
              setPage(1);
              fetchHolidays();
            } else {
              setMessage({ type: 'error', text: data.error || 'Failed to import holidays' });
            }
          })
          .catch(() => setMessage({ type: 'error', text: 'An error occurred while importing holidays' }))
          .finally(() => setImporting(false));
      } catch {
        setMessage({ type: 'error', text: 'Failed to parse the Excel file. Please ensure it is valid.' });
      }
    };
    reader.readAsArrayBuffer(file);
  };

  if (permLoading) {
    return (
      <AdminLayout>
        <div className="flex items-center justify-center py-24">
          <Loader2 className="w-8 h-8 text-[#8c76f0] animate-spin" />
        </div>
      </AdminLayout>
    );
  }

  return (
    <AdminLayout>
      <div className="space-y-6">
        {/* Page header */}
        <div className="flex flex-col md:flex-row md:items-center md:justify-between gap-4">
          <div>
            <h1 className="text-2xl font-bold text-gray-900 flex items-center gap-2">
              <CalendarClock className="w-6 h-6 text-[#8c76f0]" />
              Banking Holidays
            </h1>
            <p className="text-sm text-gray-500 mt-1">
              Holidays listed here shift the Expected Settlement Date on transactions to the next working day.
            </p>
          </div>
          <div className="flex flex-wrap gap-3">
            <button
              onClick={downloadTemplate}
              className="flex items-center gap-2 px-4 py-2.5 border-2 border-[#8c76f0] text-[#8c76f0] rounded-xl font-medium hover:bg-purple-50 transition-colors text-sm"
            >
              <Download className="w-4 h-4" />
              Download Template
            </button>
            <button
              onClick={() => fileInputRef.current?.click()}
              disabled={importing || !canEdit}
              className="flex items-center gap-2 px-4 py-2.5 bg-gradient-to-r from-[#8c76f0] to-purple-600 text-white rounded-xl font-medium hover:opacity-90 transition-opacity text-sm disabled:opacity-50"
            >
              {importing ? <Loader2 className="w-4 h-4 animate-spin" /> : <Upload className="w-4 h-4" />}
              {importing ? 'Importing…' : 'Upload Excel'}
            </button>
            <button
              onClick={openAdd}
              disabled={!canEdit}
              className="flex items-center gap-2 px-4 py-2.5 border-2 border-[#8c76f0] text-[#8c76f0] rounded-xl font-medium hover:bg-purple-50 transition-colors text-sm disabled:opacity-50"
            >
              <CalendarDays className="w-4 h-4" />
              Add Holiday
            </button>
          </div>
        </div>

        <input
          ref={fileInputRef}
          type="file"
          accept=".xlsx,.xls"
          className="hidden"
          onChange={handleFile}
        />

        {message && (
          <div className={`flex items-center gap-2 p-4 rounded-xl border ${
            message.type === 'success'
              ? 'bg-green-50 border-green-300 text-green-800'
              : 'bg-red-50 border-red-300 text-red-800'
          }`}>
            {message.type === 'success' ? <CheckCircle className="w-5 h-5 flex-shrink-0" /> : <AlertCircle className="w-5 h-5 flex-shrink-0" />}
            <span className="text-sm">{message.text}</span>
            <button onClick={() => setMessage(null)} className="ml-auto text-gray-400 hover:text-gray-600">
              <X className="w-4 h-4" />
            </button>
          </div>
        )}

        {/* Add / edit form */}
        {showForm && (
          <SectionCard
            icon={CalendarDays}
            title={editingId ? 'Update Holiday' : 'Add Holiday'}
            subtitle="Settlement falling on this date moves to the next working day."
          >
            <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
              <div>
                <label className="block text-sm font-medium text-gray-700 mb-2">Date</label>
                <input
                  type="date"
                  value={formDate}
                  onChange={(e) => setFormDate(e.target.value)}
                  className={inputCls}
                />
              </div>
              <div className="md:col-span-2">
                <label className="block text-sm font-medium text-gray-700 mb-2">Purpose of Holiday</label>
                <input
                  type="text"
                  value={formPurpose}
                  onChange={(e) => setFormPurpose(e.target.value)}
                  placeholder="e.g. Republic Day"
                  maxLength={200}
                  className={inputCls}
                />
              </div>
            </div>
            <div className="flex gap-3 mt-6">
              <button
                onClick={handleSaveHoliday}
                disabled={saving || !canEdit}
                className="flex items-center gap-2 px-6 py-2.5 bg-gradient-to-r from-[#8c76f0] to-purple-600 text-white rounded-xl font-medium hover:opacity-90 transition-opacity disabled:opacity-50"
              >
                {saving ? <Loader2 className="w-4 h-4 animate-spin" /> : <Save className="w-4 h-4" />}
                {editingId ? 'Update Holiday' : 'Add Holiday'}
              </button>
              <button
                onClick={() => setShowForm(false)}
                className="px-6 py-2.5 border-2 border-gray-300 text-gray-700 rounded-xl font-medium hover:bg-gray-50 transition-colors"
              >
                Cancel
              </button>
            </div>
          </SectionCard>
        )}

        {/* Holiday list */}
        <SectionCard
          icon={FileSpreadsheet}
          title="Holiday List"
          subtitle={`${holidays.length} holiday${holidays.length === 1 ? '' : 's'} configured`}
        >
          {loading ? (
            <div className="flex items-center justify-center py-12">
              <Loader2 className="w-6 h-6 text-[#8c76f0] animate-spin" />
            </div>
          ) : holidays.length === 0 ? (
            <div className="text-center py-12 text-gray-500">
              <CalendarClock className="w-10 h-10 mx-auto mb-3 text-gray-300" />
              <p className="text-sm">No banking holidays added yet. Use "Add Holiday" or upload an Excel list.</p>
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full">
                <thead>
                  <tr className="border-b border-gray-200">
                    <SortableTh label="Date" sortKey="date" sortConfig={sortConfig} onSort={onSort} className="text-left py-3 px-4 text-xs font-semibold text-gray-600 uppercase tracking-wider" />
                    <SortableTh label="Purpose of Holiday" sortKey="purpose" sortConfig={sortConfig} onSort={onSort} className="text-left py-3 px-4 text-xs font-semibold text-gray-600 uppercase tracking-wider" />
                    <SortableTh label="Last Updated" sortKey="lastUpdated" sortConfig={sortConfig} onSort={onSort} className="text-left py-3 px-4 text-xs font-semibold text-gray-600 uppercase tracking-wider" />
                    {canEdit && <th className="text-right py-3 px-4 text-xs font-semibold text-gray-600 uppercase tracking-wider">Actions</th>}
                  </tr>
                </thead>
                <tbody>
                  {pagedHolidays.map((h) => (
                    <tr key={h.id} className="border-b border-gray-100 hover:bg-gray-50 transition-colors">
                      <td className="py-3 px-4 text-sm font-medium text-gray-900">{h.date}</td>
                      <td className="py-3 px-4 text-sm text-gray-700">{h.purpose}</td>
                      <td className="py-3 px-4 text-sm text-gray-500">{fmtDt(h.updatedAt || h.createdAt)}</td>
                      {canEdit && (
                        <td className="py-3 px-4 text-right">
                          <div className="flex items-center justify-end gap-2">
                            <button
                              onClick={() => openEdit(h)}
                              className="p-2 text-[#8c76f0] hover:bg-purple-50 rounded-lg transition-colors"
                              title="Edit"
                            >
                              <Pencil className="w-4 h-4" />
                            </button>
                            <button
                              onClick={() => handleDelete(h)}
                              disabled={deletingId === h.id}
                              className="p-2 text-red-500 hover:bg-red-50 rounded-lg transition-colors disabled:opacity-50"
                              title="Delete"
                            >
                              {deletingId === h.id ? <Loader2 className="w-4 h-4 animate-spin" /> : <Trash2 className="w-4 h-4" />}
                            </button>
                          </div>
                        </td>
                      )}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
          {totalRows > 0 && (
            <div className="flex flex-col sm:flex-row items-center justify-between gap-3 mt-4 pt-4 border-t border-gray-200">
              <div className="flex items-center gap-2 text-sm text-gray-600">
                <span>Rows per page</span>
                <select
                  value={pageSize}
                  onChange={(e) => {
                    setPageSize(Number(e.target.value));
                    setPage(1);
                  }}
                  className="px-2 py-1.5 border-2 border-gray-300 rounded-lg text-sm focus:border-[#8c76f0] outline-none"
                >
                  {PAGE_SIZE_OPTIONS.map((n) => (
                    <option key={n} value={n}>{n}</option>
                  ))}
                </select>
                <span className="text-gray-500">Showing {rangeStart}–{rangeEnd} of {totalRows}</span>
              </div>
              <div className="flex items-center gap-2">
                <button
                  onClick={() => setPage(safePage - 1)}
                  disabled={safePage <= 1}
                  className="p-2 border-2 border-gray-300 rounded-lg text-gray-600 hover:bg-gray-50 transition-colors disabled:opacity-40 disabled:cursor-not-allowed"
                  title="Previous page"
                >
                  <ChevronLeft className="w-4 h-4" />
                </button>
                <span className="text-sm text-gray-600 px-2">Page {safePage} of {totalPages}</span>
                <button
                  onClick={() => setPage(safePage + 1)}
                  disabled={safePage >= totalPages}
                  className="p-2 border-2 border-gray-300 rounded-lg text-gray-600 hover:bg-gray-50 transition-colors disabled:opacity-40 disabled:cursor-not-allowed"
                  title="Next page"
                >
                  <ChevronRight className="w-4 h-4" />
                </button>
              </div>
            </div>
          )}
        </SectionCard>
      </div>
    </AdminLayout>
  );
}
