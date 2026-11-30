import { useState, useEffect, useCallback, useRef } from 'react';
import { Search, LogIn, ArrowLeft, Sheet } from 'lucide-react';
import { useNavigate } from 'react-router-dom';
import StatusBadge from '../components/StatusBadge';
import Modal from '../components/Modal';
import PageEnter from '../components/PageEnter';
import DataTable from '../components/DataTable';
import { publicApi } from '../api';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../components/Toast';
import { CATEGORIES, FACTORIES } from '../constants';
import { formatValidityLabel } from '../utils/validity';
import { formatDate } from '../utils/date';
import { exportJsonToXLSX } from '../utils/xlsxExport';

function getCertStatus(expirationDate, remarks) {
  if (remarks === 'INACTIVE') return 'invalid';
  if (!expirationDate) return 'valid';
  const today = new Date().toISOString().split('T')[0];
  const in10 = new Date(Date.now() + 10 * 86400000).toISOString().split('T')[0];
  if (expirationDate < today) return 'expired';
  if (expirationDate <= in10) return 'expiring';
  return 'valid';
}

function getExpirationUrgency(expirationDate) {
  if (!expirationDate) return 'none';
  const today = new Date().toISOString().split('T')[0];
  const in30 = new Date(Date.now() + 30 * 86400000).toISOString().split('T')[0];
  if (expirationDate < today) return 'expired';
  if (expirationDate <= in30) return 'expiring30';
  return 'valid';
}

const CERT_RECERT_OPTIONS = ['CERT', 'RE-CERT'];
const PASS_FAIL_OPTIONS = ['Passed', 'Failed'];
const CLASSIFICATION_CHIP_STYLES = {
  Beginner: 'bg-green-50 text-green-700 border border-green-200',
  Basic: 'bg-blue-50 text-[#1D72B8] border border-blue-200',
  Advanced: 'bg-amber-50 text-amber-700 border border-amber-200',
  Expert: 'bg-purple-50 text-purple-700 border border-purple-200',
  'Non-sensing': 'bg-slate-50 text-slate-700 border border-slate-200',
  Sensing: 'bg-cyan-50 text-cyan-700 border border-cyan-200',
  Critical: 'bg-red-50 text-red-700 border border-red-200',
  Difficult: 'bg-orange-50 text-orange-700 border border-orange-200',
  Easy: 'bg-emerald-50 text-emerald-700 border border-emerald-200',
  Special: 'bg-indigo-50 text-indigo-700 border border-indigo-200',
};

function getClassificationChipClass(value) {
  return CLASSIFICATION_CHIP_STYLES[value] || 'bg-gray-100 text-gray-600 border border-gray-200';
}

const TAKE_OPTIONS = [
  { value: 1, label: '1st Take' },
  { value: 2, label: '2nd Take' },
  { value: 3, label: '3rd Take' },
];

function certRecertLabel(value) {
  if (!value) return '';
  if (value === 'RE-CERT') return 'RE-CERT';
  if (value === 'CERT') return 'CERT';
  return '';
}

function buildFilterParams({
  search, searchMode, filterFactory, filterLine, filterTeam, filterCategory, filterStatus,
  filterCertRecert, filterPassFail, filterTake, filterDateFrom, filterDateTo,
  filterExpiryFrom, filterExpiryTo,
}) {
  const params = {};
  const term = (search || '').trim();
  if (term) {
    if (searchMode === 'training') params.title = term;
    else params.search = term;
  }
  if (filterFactory) params.factory = filterFactory;
  if (filterLine) params.line = filterLine;
  if (filterTeam) params.team = filterTeam;
  if (filterCategory) params.category = filterCategory;
  if (filterCertRecert) params.cert_recert = filterCertRecert;
  if (filterPassFail) params.pass_fail = filterPassFail;
  if (filterTake) params.take = filterTake;
  if (filterDateFrom) params.date_from = filterDateFrom;
  if (filterDateTo) params.date_to = filterDateTo;
  if (filterExpiryFrom) params.expiry_from = filterExpiryFrom;
  if (filterExpiryTo) params.expiry_to = filterExpiryTo;
  if (filterStatus === 'expired') params.expired = 'true';
  if (filterStatus === 'expiring') params.expiring_soon = 'true';
  if (filterStatus === 'no_expiry') params.no_expiry = 'true';
  return params;
}

export default function ViewerDashboard() {
  const navigate = useNavigate();
  const { user } = useAuth();
  const { show: toast } = useToast();

  const [records, setRecords] = useState([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [exporting, setExporting] = useState(false);
  const isInitialLoad = useRef(true);

  const [search, setSearch] = useState('');
  const [searchMode, setSearchMode] = useState('employee');
  const [filterFactory, setFilterFactory] = useState('');
  const [filterLine, setFilterLine] = useState('');
  const [filterTeam, setFilterTeam] = useState('');
  const [filterCategory, setFilterCategory] = useState('');
  const [filterStatus, setFilterStatus] = useState('');
  const [filterCertRecert, setFilterCertRecert] = useState('');
  const [filterPassFail, setFilterPassFail] = useState('');
  const [filterTake, setFilterTake] = useState('');
  const [filterDateFrom, setFilterDateFrom] = useState('');
  const [filterDateTo, setFilterDateTo] = useState('');
  const [filterExpiryFrom, setFilterExpiryFrom] = useState('');
  const [filterExpiryTo, setFilterExpiryTo] = useState('');
  const [lines, setLines] = useState([]);
  const [teams, setTeams] = useState([]);

  const [viewModal, setViewModal] = useState(false);
  const [selected, setSelected] = useState(null);

  const load = useCallback(async () => {
    if (isInitialLoad.current) setLoading(true);
    else setRefreshing(true);
    try {
      const params = buildFilterParams({
        search, searchMode, filterFactory, filterLine, filterTeam, filterCategory, filterStatus,
        filterCertRecert, filterPassFail, filterTake, filterDateFrom, filterDateTo,
        filterExpiryFrom, filterExpiryTo,
      });
      const [trRes, filtersRes] = await Promise.all([
        publicApi.trainings(params),
        publicApi.filters(),
      ]);
      setRecords(trRes.data || []);
      setLines(filtersRes.data?.lines || []);
      setTeams(filtersRes.data?.teams || []);
    } catch {
      setRecords([]);
      toast('Failed to load training records.', 'error');
    } finally {
      setLoading(false);
      setRefreshing(false);
      isInitialLoad.current = false;
    }
  }, [
    search, searchMode, filterFactory, filterLine, filterTeam, filterCategory, filterStatus,
    filterCertRecert, filterPassFail, filterTake, filterDateFrom, filterDateTo,
    filterExpiryFrom, filterExpiryTo,
  ]);

  useEffect(() => { load(); }, [load]);

  const hasActiveFilters = Boolean(
    search || filterFactory || filterLine || filterTeam || filterCategory || filterStatus
    || filterCertRecert || filterPassFail || filterTake || filterDateFrom
    || filterDateTo || filterExpiryFrom || filterExpiryTo,
  );

  const clearFilters = () => {
    setSearch('');
    setSearchMode('employee');
    setFilterFactory('');
    setFilterLine('');
    setFilterTeam('');
    setFilterCategory('');
    setFilterStatus('');
    setFilterCertRecert('');
    setFilterPassFail('');
    setFilterTake('');
    setFilterDateFrom('');
    setFilterDateTo('');
    setFilterExpiryFrom('');
    setFilterExpiryTo('');
  };

  const openView = (record) => {
    setSelected(record);
    setViewModal(true);
  };

  const handleExport = async () => {
    setExporting(true);
    try {
      if (!records.length) {
        toast('No records to export for the current filters.', 'warning');
        return;
      }
      const now = new Date();
      const pad = (n) => String(n).padStart(2, '0');
      const stamp = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}_${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`;
      const isoDate = (v) => (v ? String(v).slice(0, 10) : '');
      const rows = records.map((r) => ({
        'Employee ID': r.emp_code || '',
        'Full Name': r.employee_name || '',
        Factory: r.factory || '',
        Line: r.line || '',
        Team: r.team || '',
        Classification: r.process_classification || '',
        'Training Title': r.title || '',
        Category: r.category || '',
        Take: TAKE_OPTIONS.find((o) => o.value === r.take)?.label || `${r.take || 1}st Take`,
        Validity: formatValidityLabel(r),
        'Training Date (YYYY-MM-DD)': isoDate(r.training_date),
        Trainer: r.trainer || '',
        'Expiration (YYYY-MM-DD)': r.expiration_date ? isoDate(r.expiration_date) : 'No expiry',
        'CERT/RE-CERT': certRecertLabel(r.cert_recert),
        'Passed/Failed': r.pass_fail === 'Failed' ? 'Failed' : r.pass_fail === 'Passed' ? 'Passed' : '',
        Remarks: r.remarks === 'INACTIVE' ? 'INACTIVE' : r.remarks === 'ACTIVE' ? 'ACTIVE' : '',
      }));
      exportJsonToXLSX(rows, 'Training Records', `JAE-TRMS-Public-Training-Records-${stamp}.xlsx`);
      toast(`Exported ${rows.length} records to Excel.`, 'success');
    } catch {
      toast('Export failed.', 'error');
    } finally {
      setExporting(false);
    }
  };

  const columns = [
    { key: 'employee_name', label: 'Employee', className: 'w-44 min-w-44', render: (v, row) => (
      <div>
        <p className="text-gray-900 font-medium text-sm">{v}</p>
        <p className="text-xs text-gray-500">{row.emp_code}</p>
      </div>
    )},
    { key: 'factory', label: 'Factory', render: (v) => (
      <span className="text-sm text-gray-700">{v || '—'}</span>
    )},
    { key: 'process_classification', label: 'Classification', render: (v) => (v ? (
      <span className={`text-xs font-medium px-2 py-0.5 rounded-full ${getClassificationChipClass(v)}`}>{v}</span>
    ) : (
      <span className="text-xs text-gray-400">—</span>
    ))},
    { key: 'title', label: 'Training Title', render: (v) => (
      <span className="text-sm text-gray-600">{v}</span>
    )},
    { key: 'line', label: 'Line', render: (v) => (
      <span className="text-sm text-gray-700">{v || '—'}</span>
    )},
    { key: 'team', label: 'Team', render: (v) => (
      <span className="text-sm text-gray-700">{v || '—'}</span>
    )},
    { key: 'category', label: 'Category', render: (v) => (
      <span className="text-sm text-gray-700">{v || '—'}</span>
    )},
    { key: 'take', label: 'Take', render: (v) => (
      <span className="text-sm text-gray-700">
        {TAKE_OPTIONS.find((o) => o.value === v)?.label || `${v || 1}st Take`}
      </span>
    )},
    { key: 'validity', label: 'Validity', render: (_, row) => (
      <span className="text-sm text-gray-700">{formatValidityLabel(row)}</span>
    )},
    { key: 'training_date', label: 'Training Date (MM/DD/YYYY)', render: (v) => formatDate(v) },
    { key: 'trainer', label: 'Trainer', render: (v) => (
      <span className="text-sm text-gray-600">{v || '—'}</span>
    )},
    { key: 'expiration_date', label: 'Expiration (MM/DD/YYYY)', render: (v) => {
      const urgency = getExpirationUrgency(v);
      const colorClass = urgency === 'valid'
        ? 'text-green-600'
        : urgency === 'none'
          ? 'text-gray-500'
          : 'text-red-600';
      return (
        <span className={`text-sm font-medium ${colorClass}`}>
          {v ? formatDate(v) : 'No expiry'}
        </span>
      );
    }},
    { key: 'cert_recert', label: 'CERT/RE-CERT', className: 'w-28 max-w-28 px-2', render: (v) => {
      const label = certRecertLabel(v);
      if (!label) return <span className="text-gray-400">—</span>;
      return (
        <span className={`text-xs font-medium px-2 py-0.5 rounded-full ${
          label === 'CERT'
            ? 'bg-green-50 text-green-700 border border-green-200'
            : 'bg-amber-50 text-amber-700 border border-amber-200'
        }`}>
          {label}
        </span>
      );
    }},
    { key: 'pass_fail', label: 'Passed/Failed', className: 'w-28 max-w-28 px-2', render: (v) => {
      const label = v === 'Failed' ? 'Failed' : v === 'Passed' ? 'Passed' : '';
      if (!label) return <span className="text-gray-400">—</span>;
      return (
        <span className={`text-xs font-medium px-2 py-0.5 rounded-full ${
          label === 'Passed'
            ? 'bg-green-50 text-green-700 border border-green-200'
            : 'bg-red-50 text-red-700 border border-red-200'
        }`}>
          {label}
        </span>
      );
    }},
    { key: 'remarks', label: 'Remarks', className: 'w-32 max-w-32 px-2', sortable: false, render: (v) => {
      const value = v === 'INACTIVE' ? 'INACTIVE' : v === 'ACTIVE' ? 'ACTIVE' : '';
      if (!value) return <span className="text-gray-400">—</span>;
      return (
        <span className={`text-xs font-medium px-2 py-0.5 rounded-full ${
          value === 'ACTIVE'
            ? 'bg-green-50 text-green-700 border border-green-200'
            : 'bg-gray-50 text-gray-600 border border-gray-200'
        }`}>
          {value}
        </span>
      );
    }},
    { key: 'actions', label: '', sortable: false, render: (_, row) => (
      <div className="flex items-center gap-1">
        <button
          onClick={(e) => { e.stopPropagation(); openView(row); }}
          className="px-2.5 py-1 text-xs font-medium text-gray-500 bg-gray-50 hover:text-[#1D72B8] hover:bg-blue-50 rounded-lg transition-colors"
        >
          View
        </button>
      </div>
    )},
  ];

  return (
    <div className="h-screen bg-white flex flex-col overflow-hidden app-scroll-lock">
      <header className="flex-shrink-0 bg-white border-b border-gray-200 px-6 py-3 z-30">
        <div className="w-full mx-auto flex items-center justify-between">
          <div className="flex items-center gap-4 min-w-0">
            <img src={`${import.meta.env.BASE_URL}jae-logo.png`} alt="JAE" className="h-10 w-auto object-contain flex-shrink-0" />
            <div className="min-w-0">
              <p className="text-base font-bold text-gray-900 leading-tight truncate">Training Records Management System</p>
              <p className="text-xs text-gray-500">Public Training Records</p>
            </div>
          </div>
          {user ? (
            <button
              onClick={() => navigate('/dashboard')}
              className="flex items-center gap-2 text-sm text-gray-500 hover:text-gray-900 bg-white hover:bg-gray-100 px-4 py-2 rounded-lg transition-colors"
            >
              <ArrowLeft size={14} /> Back to Dashboard
            </button>
          ) : (
            <button
              onClick={() => navigate('/login')}
              className="flex items-center gap-2 text-sm text-gray-500 hover:text-gray-900 bg-white hover:bg-gray-100 px-4 py-2 rounded-lg transition-colors"
            >
              <LogIn size={14} /> Staff Login
            </button>
          )}
        </div>
      </header>

      <PageEnter className="flex-1 min-h-0 flex flex-col overflow-hidden">
        <main className="flex-1 min-h-0 flex flex-col w-full mx-auto px-6 pt-4 pb-3">
          <div className="flex-shrink-0 space-y-3 bg-white pb-3 mb-3 border-b border-gray-100">
            <div className="flex items-start justify-between gap-4">
              <div>
                <h1 className="text-2xl font-bold text-gray-900">Training Records</h1>
                <p className="text-gray-500 mt-0.5 text-sm">Read-only view of active employee training records.</p>
              </div>
              <button
                onClick={handleExport}
                disabled={exporting}
                className="flex items-center gap-2 text-gray-500 hover:text-green-700 text-sm px-3 py-2 rounded-lg hover:bg-green-50 border border-gray-200 hover:border-green-200 transition-colors disabled:opacity-40 whitespace-nowrap flex-shrink-0"
                title="Export filtered records to Excel"
              >
                <Sheet size={14} />
                {exporting ? 'Exporting…' : 'Export Excel'}
              </button>
            </div>

            <div className="relative w-full flex">
              <select
                value={searchMode}
                onChange={(e) => { setSearchMode(e.target.value); setSearch(''); }}
                className="bg-gray-50 border border-gray-200 border-r-0 rounded-l-lg pl-3 py-2 text-sm text-gray-700 focus:outline-none focus:ring-2 focus:ring-[#1D72B8] flex-shrink-0"
              >
                <option value="employee">Employee</option>
                <option value="training">Training Title</option>
              </select>
              <div className="relative flex-1">
                <Search size={16} className="absolute left-3 top-1/2 -translate-y-1/2 text-gray-400" />
                <input
                  type="text"
                  placeholder={searchMode === 'employee' ? 'Search employee name or ID...' : 'Search training title...'}
                  value={search}
                  onChange={(e) => setSearch(e.target.value)}
                  autoCorrect="off"
                  autoCapitalize="off"
                  spellCheck={false}
                  className="w-full bg-white border border-gray-200 rounded-r-lg pl-9 pr-4 py-2 text-sm text-gray-900 placeholder-gray-400 focus:outline-none focus:ring-2 focus:ring-[#1D72B8]"
                />
              </div>
            </div>

            <div className="flex flex-wrap gap-3">
              <select
                value={filterFactory}
                onChange={(e) => setFilterFactory(e.target.value)}
                className="bg-white border border-gray-200 rounded-lg px-3 py-2 text-sm text-gray-900 focus:outline-none focus:ring-2 focus:ring-[#1D72B8]"
              >
                <option value="">All Factories</option>
                {FACTORIES.map((f) => <option key={f} value={f}>{f}</option>)}
              </select>
              <select
                value={filterLine}
                onChange={(e) => setFilterLine(e.target.value)}
                className="bg-white border border-gray-200 rounded-lg px-3 py-2 text-sm text-gray-900 focus:outline-none focus:ring-2 focus:ring-[#1D72B8] max-w-64"
              >
                <option value="">All Lines</option>
                {lines.map((l) => <option key={l} value={l}>{l}</option>)}
              </select>
              <select
                value={filterTeam}
                onChange={(e) => setFilterTeam(e.target.value)}
                className="bg-white border border-gray-200 rounded-lg px-3 py-2 text-sm text-gray-900 focus:outline-none focus:ring-2 focus:ring-[#1D72B8] max-w-64"
              >
                <option value="">All Teams</option>
                {teams.map((t) => <option key={t} value={t}>{t}</option>)}
              </select>
              <select
                value={filterCategory}
                onChange={(e) => setFilterCategory(e.target.value)}
                className="bg-white border border-gray-200 rounded-lg px-3 py-2 text-sm text-gray-900 focus:outline-none focus:ring-2 focus:ring-[#1D72B8]"
              >
                <option value="">All Categories</option>
                {CATEGORIES.map((c) => <option key={c} value={c}>{c}</option>)}
              </select>
              <select
                value={filterStatus}
                onChange={(e) => setFilterStatus(e.target.value)}
                className="bg-white border border-gray-200 rounded-lg px-3 py-2 text-sm text-gray-900 focus:outline-none focus:ring-2 focus:ring-[#1D72B8]"
              >
                <option value="">All Expiry</option>
                <option value="expired">Expired</option>
                <option value="expiring">Expiring Soon</option>
                <option value="no_expiry">No Expiry</option>
              </select>
              <select
                value={filterCertRecert}
                onChange={(e) => setFilterCertRecert(e.target.value)}
                className="bg-white border border-gray-200 rounded-lg px-3 py-2 text-sm text-gray-900 focus:outline-none focus:ring-2 focus:ring-[#1D72B8]"
              >
                <option value="">All CERT/RE-CERT</option>
                {CERT_RECERT_OPTIONS.map((s) => <option key={s} value={s}>{s}</option>)}
              </select>
              <select
                value={filterPassFail}
                onChange={(e) => setFilterPassFail(e.target.value)}
                className="bg-white border border-gray-200 rounded-lg px-3 py-2 text-sm text-gray-900 focus:outline-none focus:ring-2 focus:ring-[#1D72B8]"
              >
                <option value="">All Passed/Failed</option>
                {PASS_FAIL_OPTIONS.map((s) => <option key={s} value={s}>{s}</option>)}
              </select>
              <select
                value={filterTake}
                onChange={(e) => setFilterTake(e.target.value)}
                className="bg-white border border-gray-200 rounded-lg px-3 py-2 text-sm text-gray-900 focus:outline-none focus:ring-2 focus:ring-[#1D72B8]"
              >
                <option value="">All Takes</option>
                {TAKE_OPTIONS.map((o) => <option key={o.value} value={o.value}>{o.label}</option>)}
              </select>
              <div className="flex items-center gap-2">
                <span className="text-xs text-gray-500 whitespace-nowrap">Training date:</span>
                <input
                  type="date"
                  value={filterDateFrom}
                  onChange={(e) => setFilterDateFrom(e.target.value)}
                  title="Training date from"
                  className="bg-white border border-gray-200 rounded-lg px-3 py-2 text-sm text-gray-900 focus:outline-none focus:ring-2 focus:ring-[#1D72B8]"
                />
                <span className="text-xs text-gray-400">to</span>
                <input
                  type="date"
                  value={filterDateTo}
                  onChange={(e) => setFilterDateTo(e.target.value)}
                  title="Training date to"
                  className="bg-white border border-gray-200 rounded-lg px-3 py-2 text-sm text-gray-900 focus:outline-none focus:ring-2 focus:ring-[#1D72B8]"
                />
              </div>
              <div className="flex items-center gap-2">
                <span className="text-xs text-gray-500 whitespace-nowrap">Expiration:</span>
                <input
                  type="date"
                  value={filterExpiryFrom}
                  onChange={(e) => setFilterExpiryFrom(e.target.value)}
                  title="Expiration date from"
                  className="bg-white border border-gray-200 rounded-lg px-3 py-2 text-sm text-gray-900 focus:outline-none focus:ring-2 focus:ring-[#1D72B8]"
                />
                <span className="text-xs text-gray-400">to</span>
                <input
                  type="date"
                  value={filterExpiryTo}
                  onChange={(e) => setFilterExpiryTo(e.target.value)}
                  title="Expiration date to"
                  className="bg-white border border-gray-200 rounded-lg px-3 py-2 text-sm text-gray-900 focus:outline-none focus:ring-2 focus:ring-[#1D72B8]"
                />
              </div>
              {hasActiveFilters && (
                <button
                  onClick={clearFilters}
                  className="text-sm text-gray-500 hover:text-red-600 hover:bg-red-50 px-3 py-2 rounded-lg border border-gray-200 hover:border-red-200 transition-colors"
                >
                  Clear filters
                </button>
              )}
            </div>
          </div>

          <div className="flex-1 min-h-0 flex flex-col">
            <DataTable
              columns={columns}
              data={records}
              loading={loading && !refreshing}
              refreshing={refreshing}
              tableClassName="table-fixed"
              emptyMessage="No training records found."
              defaultSort={{ key: 'training_date', dir: 'desc' }}
              stickyHeader
              pageSize={7}
              pageSizeOptions={[7, 10, 15, 25, 50]}
              onRowClick={openView}
              rowClassName={(row) => (
                getExpirationUrgency(row.expiration_date) === 'expired'
                  ? 'bg-red-50 hover:bg-red-100'
                  : ''
              )}
            />
          </div>

          <p className="flex-shrink-0 text-xs text-gray-400 mt-3 text-center">
            JAE Philippines, Inc. — Read-only public view.
          </p>
        </main>
      </PageEnter>

      <Modal open={viewModal} onClose={() => setViewModal(false)} title="Training Record Details" size="md">
        {selected && (
          <dl className="space-y-3">
            {[
              { label: 'Employee', value: `${selected.employee_name} (${selected.emp_code})` },
              { label: 'Factory', value: selected.factory || '—' },
              { label: 'Line', value: selected.line || '—' },
              { label: 'Team', value: selected.team || '—' },
              { label: 'Training Title', value: selected.title },
              { label: 'Category', value: selected.category || '—' },
              { label: 'Training Date', value: formatDate(selected.training_date) },
              { label: 'Trainer', value: selected.trainer || '—' },
              { label: 'Validity', value: formatValidityLabel(selected) },
              { label: 'Expiration Date', value: selected.expiration_date ? formatDate(selected.expiration_date) : 'None' },
              { label: 'Status', value: <StatusBadge status={getCertStatus(selected.expiration_date, selected.remarks)} /> },
              { label: 'Process Classification', value: selected.process_classification || '—' },
              { label: 'CERT/RE-CERT', value: certRecertLabel(selected.cert_recert) || '—' },
              { label: 'Passed/Failed', value: selected.pass_fail === 'Failed' ? 'Failed' : selected.pass_fail === 'Passed' ? 'Passed' : '—' },
              { label: 'Take', value: TAKE_OPTIONS.find((o) => o.value === selected.take)?.label || `${selected.take || 1}st Take` },
              { label: 'Remarks', value: selected.remarks === 'INACTIVE' ? 'INACTIVE' : selected.remarks === 'ACTIVE' ? 'ACTIVE' : '—' },
            ].map(({ label, value }) => (
              <div key={label} className="flex justify-between gap-4 py-2 border-b border-gray-200">
                <dt className="text-sm text-gray-500 flex-shrink-0">{label}</dt>
                <dd className="text-sm text-gray-900 text-right">{value}</dd>
              </div>
            ))}
          </dl>
        )}
      </Modal>
    </div>
  );
}
