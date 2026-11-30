import { useState, useEffect, useCallback, useRef } from 'react';
import { useSearchParams } from 'react-router-dom';
import { Plus, Search, Sheet, CheckSquare, Archive, Upload } from 'lucide-react';
import Layout from '../components/Layout';
import DataTable from '../components/DataTable';
import Modal from '../components/Modal';
import FieldLabel from '../components/FieldLabel';
import StatusBadge from '../components/StatusBadge';
import SearchableSelect from '../components/SearchableSelect';
import { trainingsApi, employeesApi, reportsApi } from '../api';
import { useAuth } from '../context/AuthContext';
import { useToast } from '../components/Toast';
import { CATEGORIES, FACTORIES } from '../constants';

import {
  DEFAULT_VALIDITY_AMOUNT,
  DEFAULT_VALIDITY_UNIT,
  VALIDITY_UNITS,
  calcExpirationPreview,
  formatValidityLabel,
  getValidityPreviewLabel,
  recordToValidityForm,
  validityFormToPayload,
} from '../utils/validity';
import { formatDate } from '../utils/date';
import { exportJsonToXLSX } from '../utils/xlsxExport';
import SwitchToggle from '../components/SwitchToggle';

function getCertStatus(expirationDate, remarks) {
  if (remarks === 'INACTIVE') return 'invalid';
  if (!expirationDate) return 'valid';
  const today = new Date().toISOString().split('T')[0];
  const in60 = new Date(Date.now() + 10 * 86400000).toISOString().split('T')[0];
  if (expirationDate < today) return 'expired';
  if (expirationDate <= in60) return 'expiring';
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
const REMARKS_OPTIONS = ['ACTIVE', 'INACTIVE'];
const PROCESS_CLASSIFICATION_OPTIONS = [
  'Beginner', 'Basic', 'Expert', 'Advanced', 'Non-sensing', 'Sensing',
  'Critical', 'Difficult', 'Easy', 'Special',
];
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

const emptyForm = {
  employee_id: '', title: '', category: '', training_date: '',
  trainer: '',
  validity_amount: DEFAULT_VALIDITY_AMOUNT,
  validity_unit: DEFAULT_VALIDITY_UNIT,
  no_expiry: false,
  process_classification: '', remarks: 'ACTIVE',
  cert_recert: 'CERT', pass_fail: 'Passed', take: 1,
};

function certRecertLabel(value) {
  if (!value) return '';
  if (value === 'RE-CERT') return 'RE-CERT';
  if (value === 'CERT') return 'CERT';
  return '';
}

function buildFilterParams({ search, searchMode, filterFactory, filterLine, filterTeam, filterCategory, filterStatus, filterCertRecert, filterPassFail, filterTake, filterDateFrom, filterDateTo, filterExpiryFrom, filterExpiryTo }) {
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

export default function Training() {
  const { isAdmin, isEncoder } = useAuth();
  const { show: toast } = useToast();
  const canEdit = isAdmin || isEncoder;
  const [searchParams, setSearchParams] = useSearchParams();

  const [records, setRecords] = useState([]);
  const [employees, setEmployees] = useState([]);
  const [trainingTitles, setTrainingTitles] = useState([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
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

  const [modalOpen, setModalOpen] = useState(false);
  const [viewModal, setViewModal] = useState(false);
  const [selected, setSelected] = useState(null);
  const [form, setForm] = useState(emptyForm);
  const [saving, setSaving] = useState(false);
  const [deleteConfirm, setDeleteConfirm] = useState(null);
  const [exporting, setExporting] = useState(false);
  const [importing, setImporting] = useState(false);
  const [importResult, setImportResult] = useState(null);
  const importInputRef = useRef(null);

  // Multi-select
  const [checkedIds, setCheckedIds] = useState(new Set());
  const [bulkArchiveConfirm, setBulkArchiveConfirm] = useState(false);
  const [bulkArchiving, setBulkArchiving] = useState(false);

  const load = useCallback(async () => {
    if (isInitialLoad.current) setLoading(true);
    else setRefreshing(true);
    try {
      const params = buildFilterParams({ search, searchMode, filterFactory, filterLine, filterTeam, filterCategory, filterStatus, filterCertRecert, filterPassFail, filterTake, filterDateFrom, filterDateTo, filterExpiryFrom, filterExpiryTo });
      const [trRes, empRes, titlesRes, filtersRes] = await Promise.all([
        trainingsApi.list(params),
        employeesApi.list({ status: 'active' }),
        trainingsApi.titles(),
        employeesApi.filters(),
      ]);
      setRecords(trRes.data);
      setEmployees(empRes.data);
      setTrainingTitles(titlesRes.data);
      setLines(filtersRes.data?.lines || []);
      setTeams(filtersRes.data?.teams || []);
      setCheckedIds(new Set());
    } catch (err) {
      toast('Failed to load training records.', 'error');
    } finally {
      setLoading(false);
      setRefreshing(false);
      isInitialLoad.current = false;
    }
  }, [search, searchMode, filterFactory, filterLine, filterTeam, filterCategory, filterStatus, filterCertRecert, filterPassFail, filterTake, filterDateFrom, filterDateTo, filterExpiryFrom, filterExpiryTo]);

  useEffect(() => { load(); }, [load]);

  useEffect(() => {
    if (searchParams.get('action') === 'create' && canEdit) {
      setSelected(null);
      setForm({ ...emptyForm, training_date: new Date().toISOString().split('T')[0] });
      setModalOpen(true);
      setSearchParams({}, { replace: true });
    }
  }, [searchParams, canEdit, setSearchParams]);

  const openCreate = () => {
    setSelected(null);
    setForm(emptyForm);
    setModalOpen(true);
  };

  const openEdit = (record) => {
    setSelected(record);
    const validity = recordToValidityForm(record);
    setForm({
      employee_id: record.employee_id,
      title: record.title,
      category: record.category,
      training_date: record.training_date,
      trainer: record.trainer,
      validity_amount: validity.amount,
      validity_unit: validity.unit,
      no_expiry: validity.noExpiry,
      process_classification: record.process_classification,
      remarks: record.remarks === 'INACTIVE' ? 'INACTIVE' : 'ACTIVE',
      cert_recert: certRecertLabel(record.cert_recert) || 'CERT',
      pass_fail: record.pass_fail === 'Failed' ? 'Failed' : 'Passed',
      take: record.take || 1,
    });
    setModalOpen(true);
  };

  const openView = (record) => {
    setSelected(record);
    setViewModal(true);
  };

  const handleSave = async () => {
    if (!form.employee_id || !form.title || !form.training_date) {
      toast('Employee, title, and training date are required.', 'warning');
      return;
    }
    if (!form.no_expiry) {
      const n = Number(form.validity_amount);
      if (!Number.isFinite(n) || n <= 0) {
        toast('Enter a validity amount greater than 0, or turn on No expiry.', 'warning');
        return;
      }
    }
    setSaving(true);
    const validity = validityFormToPayload({
      noExpiry: form.no_expiry,
      amount: form.validity_amount,
      unit: form.validity_unit,
    });
    const payload = {
      ...form,
      ...validity,
    };
    delete payload.validity_amount;
    delete payload.validity_unit;
    delete payload.no_expiry;
    try {
      if (selected) {
        await trainingsApi.update(selected.id, payload);
        toast('Training record updated.', 'success');
      } else {
        const res = await trainingsApi.create(payload);
        const archived = res.data?.prior_archived ?? 0;
        toast(
          archived > 0
            ? `Training record added. ${archived} prior record(s) archived.`
            : 'Training record added.',
          'success',
        );
      }
      setModalOpen(false);
      load();
      // Refresh title list so newly added titles appear immediately
      trainingsApi.titles().then(r => setTrainingTitles(r.data)).catch(() => {});
    } catch (err) {
      toast(err.response?.data?.error || 'Failed to save record.', 'error');
    } finally {
      setSaving(false);
    }
  };

  const handleDelete = async (id) => {
    try {
      await trainingsApi.remove(id);
      toast('Training record archived.', 'success');
      setDeleteConfirm(null);
      load();
    } catch (err) {
      toast(err.response?.data?.error || 'Failed to archive record.', 'error');
    }
  };

  const handleRemarksChange = async (row, remarks) => {
    if (!canEdit) return;
    const next = remarks === 'INACTIVE' ? 'INACTIVE' : 'ACTIVE';
    if ((row.remarks === 'INACTIVE' ? 'INACTIVE' : 'ACTIVE') === next) return;
    const prev = row.remarks;
    setRecords((list) => list.map((r) => (r.id === row.id ? { ...r, remarks: next } : r)));
    try {
      await trainingsApi.update(row.id, {
        remarks: next,
        validity_months: row.validity_months,
        validity_days: row.validity_days,
        training_date: row.training_date,
        title: row.title,
      });
      toast(`Remarks set to ${next}.`, 'success');
    } catch (err) {
      setRecords((list) => list.map((r) => (r.id === row.id ? { ...r, remarks: prev } : r)));
      toast(err.response?.data?.error || 'Failed to update remarks.', 'error');
    }
  };

  const handleExport = async () => {
    setExporting(true);
    try {
      const params = buildFilterParams({ search, searchMode, filterFactory, filterLine, filterTeam, filterCategory, filterStatus, filterCertRecert, filterPassFail, filterTake, filterDateFrom, filterDateTo, filterExpiryFrom, filterExpiryTo });
      const res = await reportsApi.exportTrainings(params);
      if (!res.data.length) {
        toast('No records to export for the current filters.', 'warning');
        return;
      }
      const now = new Date();
      const pad = (n) => String(n).padStart(2, '0');
      const stamp = `${now.getFullYear()}-${pad(now.getMonth() + 1)}-${pad(now.getDate())}_${pad(now.getHours())}${pad(now.getMinutes())}${pad(now.getSeconds())}`;
      const isoDate = (v) => (v ? String(v).slice(0, 10) : '');
      const rows = res.data.map((r) => ({
        'Employee ID': r.emp_code || '',
        'Full Name': r.full_name || '',
        'Factory': r.factory || '',
        'Line': r.line || '',
        'Team': r.team || '',
        'Classification': r.process_classification || '',
        'Training Title': r.title || '',
        'Category': r.category || '',
        'Take': TAKE_OPTIONS.find(o => o.value === r.take)?.label || `${r.take || 1}st Take`,
        'Validity': formatValidityLabel(r),
        'Training Date (YYYY-MM-DD)': isoDate(r.training_date),
        'Trainer': r.trainer || '',
        'Expiration (YYYY-MM-DD)': r.expiration_date ? isoDate(r.expiration_date) : 'No expiry',
        'CERT/RE-CERT': certRecertLabel(r.cert_recert),
        'Passed/Failed': r.pass_fail === 'Failed' ? 'Failed' : r.pass_fail === 'Passed' ? 'Passed' : '',
        'Remarks': r.remarks === 'INACTIVE' ? 'INACTIVE' : r.remarks === 'ACTIVE' ? 'ACTIVE' : '',
      }));
      exportJsonToXLSX(rows, 'Training Records', `JAE-TRMS-Training-Report-${stamp}.xlsx`);
      toast(`Exported ${rows.length} records to Excel.`, 'success');
    } catch {
      toast('Export failed.', 'error');
    } finally {
      setExporting(false);
    }
  };

  const handleImportClick = () => {
    if (importing) return;
    importInputRef.current?.click();
  };

  const handleImportFile = async (e) => {
    const file = e.target.files?.[0];
    e.target.value = '';
    if (!file) return;

    const name = file.name.toLowerCase();
    if (!name.endsWith('.xlsx') && !name.endsWith('.xlsm')) {
      toast('Please upload an .xlsx Excel file.', 'warning');
      return;
    }

    setImporting(true);
    try {
      const formData = new FormData();
      formData.append('file', file);
      const res = await trainingsApi.importExcel(formData);
      setImportResult(res.data);
      toast(
        `Import complete: ${res.data.trainings_created} training(s) added, ${res.data.employees_created} employee(s) added.`,
        'success',
      );
      load();
    } catch (err) {
      toast(err.response?.data?.error || 'Import failed.', 'error');
    } finally {
      setImporting(false);
    }
  };

  // Checkbox helpers
  const toggleCheck = (id) => setCheckedIds(prev => {
    const next = new Set(prev);
    next.has(id) ? next.delete(id) : next.add(id);
    return next;
  });

  const allChecked = records.length > 0 && records.every(r => checkedIds.has(r.id));
  const someChecked = records.some(r => checkedIds.has(r.id));
  const checkedCount = [...checkedIds].filter(id => records.some(r => r.id === id)).length;

  const toggleAll = () => {
    if (allChecked) {
      setCheckedIds(prev => {
        const next = new Set(prev);
        records.forEach(r => next.delete(r.id));
        return next;
      });
    } else {
      setCheckedIds(prev => {
        const next = new Set(prev);
        records.forEach(r => next.add(r.id));
        return next;
      });
    }
  };

  const handleBulkArchive = async () => {
    if (bulkArchiving) return;
    setBulkArchiving(true);
    setBulkArchiveConfirm(false);
    const ids = [...checkedIds];
    setRecords(prev => prev.filter(r => !checkedIds.has(r.id)));
    setCheckedIds(new Set());
    try {
      const res = await trainingsApi.bulkArchive(ids);
      toast(`${res.data.count} record(s) archived.`, 'success');
    } catch (err) {
      toast(err.response?.data?.error || 'Bulk archive failed.', 'error');
      load();
    } finally {
      setBulkArchiving(false);
    }
  };

  const columns = [
    ...(canEdit ? [{
      key: '__check__',
      sortable: false,
      className: 'w-10',
      label: (
        <input
          type="checkbox"
          checked={allChecked}
          ref={el => { if (el) el.indeterminate = someChecked && !allChecked; }}
          onChange={toggleAll}
          onClick={e => e.stopPropagation()}
          className="h-4 w-4 rounded border-gray-300 text-blue-600 focus:ring-blue-500 cursor-pointer"
          title={allChecked ? 'Deselect all' : 'Select all'}
        />
      ),
      render: (_, row) => (
        <input
          type="checkbox"
          checked={checkedIds.has(row.id)}
          onChange={() => toggleCheck(row.id)}
          onClick={e => e.stopPropagation()}
          className="h-4 w-4 rounded border-gray-300 text-blue-600 focus:ring-blue-500 cursor-pointer"
        />
      ),
    }] : []),
    { key: 'employee_name', label: 'Employee', className: 'w-44 min-w-44', render: (v, row) => (
      <div>
        <p className="text-gray-900 font-medium text-sm">{v}</p>
        <p className="text-xs text-gray-500">{row.emp_code}</p>
      </div>
    )},
    { key: 'factory', label: 'Factory', render: v => (
      <span className="text-sm text-gray-700">{v || '—'}</span>
    )},
    { key: 'process_classification', label: 'Classification', render: v => v ? (
      <span className={`text-xs font-medium px-2 py-0.5 rounded-full ${getClassificationChipClass(v)}`}>{v}</span>
    ) : (
      <span className="text-xs text-gray-400">—</span>
    )},
    { key: 'title', label: 'Training Title', render: v => (
      <span className="text-sm text-gray-600">{v}</span>
    )},
    { key: 'line', label: 'Line', render: v => (
      <span className="text-sm text-gray-700">{v || '—'}</span>
    )},
    { key: 'team', label: 'Team', render: v => (
      <span className="text-sm text-gray-700">{v || '—'}</span>
    )},
    { key: 'category', label: 'Category', render: v => (
      <span className="text-sm text-gray-700">{v || '—'}</span>
    )},
    { key: 'take', label: 'Take', render: v => (
      <span className="text-sm text-gray-700">
        {TAKE_OPTIONS.find(o => o.value === v)?.label || `${v || 1}st Take`}
      </span>
    )},
    { key: 'validity', label: 'Validity', render: (_, row) => (
      <span className="text-sm text-gray-700">{formatValidityLabel(row)}</span>
    )},
    { key: 'training_date', label: 'Training Date (MM/DD/YYYY)', render: v => formatDate(v) },
    { key: 'trainer', label: 'Trainer', render: v => (
      <span className="text-sm text-gray-600">{v || '—'}</span>
    )},
    { key: 'expiration_date', label: 'Expiration (MM/DD/YYYY)', render: v => {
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
    { key: 'remarks', label: 'Remarks', className: 'w-32 max-w-32 px-2', sortable: false, render: (v, row) => {
      const value = v === 'INACTIVE' ? 'INACTIVE' : v === 'ACTIVE' ? 'ACTIVE' : '';
      if (!canEdit) {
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
      }
      return (
        <select
          value={value}
          onClick={e => e.stopPropagation()}
          onChange={e => handleRemarksChange(row, e.target.value)}
          className={`w-full text-xs font-medium rounded-lg border px-2 py-1.5 focus:outline-none focus:ring-2 focus:ring-[#1D72B8] cursor-pointer ${
            value === 'ACTIVE'
              ? 'bg-green-50 text-green-700 border-green-200'
              : value === 'INACTIVE'
                ? 'bg-gray-50 text-gray-600 border-gray-200'
                : 'bg-white text-gray-500 border-gray-200'
          }`}
        >
          {!value && <option value="">—</option>}
          {REMARKS_OPTIONS.map(s => <option key={s} value={s}>{s}</option>)}
        </select>
      );
    }},
    { key: 'actions', label: '', sortable: false, render: (_, row) => (
      <div className="flex items-center gap-1">
        <button onClick={e => { e.stopPropagation(); openView(row); }} className="px-2.5 py-1 text-xs font-medium text-gray-500 bg-gray-50 hover:text-[#1D72B8] hover:bg-blue-50 rounded-lg transition-colors">
          View
        </button>
        {canEdit && (
          <>
            <button onClick={e => { e.stopPropagation(); openEdit(row); }} className="px-2.5 py-1 text-xs font-medium text-gray-500 bg-gray-50 hover:text-amber-600 hover:bg-amber-50 rounded-lg transition-colors">
              Edit
            </button>
            <button onClick={e => { e.stopPropagation(); setDeleteConfirm(row); }} className="px-2.5 py-1 text-xs font-medium text-gray-500 bg-gray-50 hover:text-amber-600 hover:bg-amber-50 rounded-lg transition-colors">
              Archive
            </button>
          </>
        )}
      </div>
    )},
  ];

  return (
    <Layout
      fill
      title="Training Records"
      actions={(
        <div className="flex items-center gap-2">
          {canEdit && (
            <>
              <input
                ref={importInputRef}
                type="file"
                accept=".xlsx,.xlsm,application/vnd.openxmlformats-officedocument.spreadsheetml.sheet"
                className="hidden"
                onChange={handleImportFile}
              />
              <button
                onClick={handleImportClick}
                disabled={importing}
                className="flex items-center gap-2 text-gray-500 hover:text-[#1D72B8] text-sm px-3 py-2 rounded-lg hover:bg-blue-50 border border-gray-200 hover:border-blue-200 transition-colors disabled:opacity-40"
                title="Import employees and training records from Excel"
              >
                <Upload size={14} />
                {importing ? 'Importing…' : 'Import Excel'}
              </button>
            </>
          )}
          <button
            onClick={handleExport}
            disabled={exporting}
            className="flex items-center gap-2 text-gray-500 hover:text-green-700 text-sm px-3 py-2 rounded-lg hover:bg-green-50 border border-gray-200 hover:border-green-200 transition-colors disabled:opacity-40"
            title="Export filtered records to Excel"
          >
            <Sheet size={14} />
            {exporting ? 'Exporting…' : 'Export Excel'}
          </button>
          {canEdit && (
            <button onClick={openCreate} className="flex items-center gap-2 bg-[#1D72B8] hover:bg-[#1864a3] text-white text-sm font-medium px-4 py-2 rounded-lg transition-colors">
              <Plus size={16} /> Add Training Record
            </button>
          )}
        </div>
      )}
    >
      {/* Filters — frozen while table scrolls */}
      <div className="flex-shrink-0 space-y-3 pb-3 mb-3 border-b border-gray-100 bg-white">
        <div className="relative w-full flex">
          <select
            value={searchMode}
            onChange={e => { setSearchMode(e.target.value); setSearch(''); }}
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
              onChange={e => setSearch(e.target.value)}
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
            onChange={e => setFilterFactory(e.target.value)}
            className="bg-white border border-gray-200 rounded-lg px-3 py-2 text-sm text-gray-900 focus:outline-none focus:ring-2 focus:ring-[#1D72B8]"
          >
            <option value="">All Factories</option>
            {FACTORIES.map(f => <option key={f} value={f}>{f}</option>)}
          </select>
          <select
            value={filterLine}
            onChange={e => setFilterLine(e.target.value)}
            className="bg-white border border-gray-200 rounded-lg px-3 py-2 text-sm text-gray-900 focus:outline-none focus:ring-2 focus:ring-[#1D72B8] max-w-64"
          >
            <option value="">All Lines</option>
            {lines.map(l => <option key={l} value={l}>{l}</option>)}
          </select>
          <select
            value={filterTeam}
            onChange={e => setFilterTeam(e.target.value)}
            className="bg-white border border-gray-200 rounded-lg px-3 py-2 text-sm text-gray-900 focus:outline-none focus:ring-2 focus:ring-[#1D72B8] max-w-64"
          >
            <option value="">All Teams</option>
            {teams.map(t => <option key={t} value={t}>{t}</option>)}
          </select>
          <select
            value={filterCategory}
            onChange={e => setFilterCategory(e.target.value)}
            className="bg-white border border-gray-200 rounded-lg px-3 py-2 text-sm text-gray-900 focus:outline-none focus:ring-2 focus:ring-[#1D72B8]"
          >
            <option value="">All Categories</option>
            {CATEGORIES.map(c => <option key={c} value={c}>{c}</option>)}
          </select>
          <select
            value={filterStatus}
            onChange={e => setFilterStatus(e.target.value)}
            className="bg-white border border-gray-200 rounded-lg px-3 py-2 text-sm text-gray-900 focus:outline-none focus:ring-2 focus:ring-[#1D72B8]"
          >
            <option value="">All Expiry</option>
            <option value="expired">Expired</option>
            <option value="expiring">Expiring Soon</option>
            <option value="no_expiry">No Expiry</option>
          </select>
          <select
            value={filterCertRecert}
            onChange={e => setFilterCertRecert(e.target.value)}
            className="bg-white border border-gray-200 rounded-lg px-3 py-2 text-sm text-gray-900 focus:outline-none focus:ring-2 focus:ring-[#1D72B8]"
          >
            <option value="">All CERT/RE-CERT</option>
            {CERT_RECERT_OPTIONS.map(s => <option key={s} value={s}>{s}</option>)}
          </select>
          <select
            value={filterPassFail}
            onChange={e => setFilterPassFail(e.target.value)}
            className="bg-white border border-gray-200 rounded-lg px-3 py-2 text-sm text-gray-900 focus:outline-none focus:ring-2 focus:ring-[#1D72B8]"
          >
            <option value="">All Passed/Failed</option>
            {PASS_FAIL_OPTIONS.map(s => <option key={s} value={s}>{s}</option>)}
          </select>
          <select
            value={filterTake}
            onChange={e => setFilterTake(e.target.value)}
            className="bg-white border border-gray-200 rounded-lg px-3 py-2 text-sm text-gray-900 focus:outline-none focus:ring-2 focus:ring-[#1D72B8]"
          >
            <option value="">All Takes</option>
            {TAKE_OPTIONS.map(o => <option key={o.value} value={o.value}>{o.label}</option>)}
          </select>
          <div className="flex items-center gap-2">
            <span className="text-xs text-gray-500 whitespace-nowrap">Training date:</span>
            <input
              type="date"
              value={filterDateFrom}
              onChange={e => setFilterDateFrom(e.target.value)}
              title="Training date from"
              className="bg-white border border-gray-200 rounded-lg px-3 py-2 text-sm text-gray-900 focus:outline-none focus:ring-2 focus:ring-[#1D72B8]"
            />
            <span className="text-xs text-gray-400">to</span>
            <input
              type="date"
              value={filterDateTo}
              onChange={e => setFilterDateTo(e.target.value)}
              title="Training date to"
              className="bg-white border border-gray-200 rounded-lg px-3 py-2 text-sm text-gray-900 focus:outline-none focus:ring-2 focus:ring-[#1D72B8]"
            />
          </div>
          <div className="flex items-center gap-2">
            <span className="text-xs text-gray-500 whitespace-nowrap">Expiration:</span>
            <input
              type="date"
              value={filterExpiryFrom}
              onChange={e => setFilterExpiryFrom(e.target.value)}
              title="Expiration date from"
              className="bg-white border border-gray-200 rounded-lg px-3 py-2 text-sm text-gray-900 focus:outline-none focus:ring-2 focus:ring-[#1D72B8]"
            />
            <span className="text-xs text-gray-400">to</span>
            <input
              type="date"
              value={filterExpiryTo}
              onChange={e => setFilterExpiryTo(e.target.value)}
              title="Expiration date to"
              className="bg-white border border-gray-200 rounded-lg px-3 py-2 text-sm text-gray-900 focus:outline-none focus:ring-2 focus:ring-[#1D72B8]"
            />
          </div>
        </div>
      </div>

      {/* Bulk Action Bar */}
      {canEdit && checkedCount > 0 && (
        <div className="flex-shrink-0 flex items-center gap-3 px-4 py-2.5 mb-2 bg-blue-50 border border-blue-200 rounded-lg">
          <CheckSquare size={16} className="text-blue-600 shrink-0" />
          <span className="text-sm text-blue-800 font-medium">{checkedCount} record{checkedCount !== 1 ? 's' : ''} selected</span>
          <div className="ml-auto flex gap-2">
            <button
              onClick={() => setBulkArchiveConfirm(true)}
              disabled={bulkArchiving}
              className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-white bg-amber-600 hover:bg-amber-500 rounded-lg transition-colors disabled:opacity-60 disabled:cursor-not-allowed"
            >
              <Archive size={13} />
              Archive Selected
            </button>
            <button
              onClick={() => setCheckedIds(new Set())}
              className="px-3 py-1.5 text-xs text-gray-600 hover:text-gray-900 bg-white hover:bg-gray-100 border border-gray-200 rounded-lg transition-colors"
            >
              Clear
            </button>
          </div>
        </div>
      )}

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
          rowClassName={(row) =>
            getExpirationUrgency(row.expiration_date) === 'expired'
              ? 'bg-red-50 hover:bg-red-100'
              : ''
          }
        />
      </div>
      {/* Add/Edit Modal */}
      <Modal open={modalOpen} onClose={() => setModalOpen(false)} title={selected ? 'Edit Training Record' : 'Add Training Record'} size="lg">
        <div className="grid grid-cols-2 gap-4">
          <div className="col-span-2">
            <FieldLabel required>Employee</FieldLabel>
            <select
              value={form.employee_id}
              onChange={e => setForm(f => ({ ...f, employee_id: e.target.value }))}
              disabled={!!selected}
              className="w-full app-input px-3 py-2.5 focus:outline-none focus:ring-2 focus:ring-[#1D72B8] disabled:opacity-60"
            >
              <option value="">Select employee...</option>
              {employees.map(e => <option key={e.id} value={e.id}>{e.full_name} ({e.employee_id})</option>)}
            </select>
          </div>
          <div className="col-span-2">
            <FieldLabel required>Training Title</FieldLabel>
            <SearchableSelect
              value={form.title}
              onChange={v => setForm(f => ({ ...f, title: v }))}
              options={trainingTitles}
              placeholder="Search or enter a training title…"
              addLabel="Add new title"
            />
          </div>
          <div>
            <label className="block text-sm font-medium text-gray-700 mb-1.5">Category</label>
            <select
              value={form.category}
              onChange={e => setForm(f => ({ ...f, category: e.target.value }))}
              className="w-full app-input px-3 py-2.5 focus:outline-none focus:ring-2 focus:ring-[#1D72B8]"
            >
              <option value="">Select category...</option>
              {CATEGORIES.map(c => <option key={c} value={c}>{c}</option>)}
            </select>
          </div>
          <div>
            <FieldLabel required>Training Date</FieldLabel>
            <input
              type="date"
              value={form.training_date}
              onChange={e => setForm(f => ({ ...f, training_date: e.target.value }))}
              className="w-full app-input px-3 py-2.5 focus:outline-none focus:ring-2 focus:ring-[#1D72B8]"
            />
          </div>
          <div className="col-span-2">
            <label className="block text-sm font-medium text-gray-700 mb-1.5">Trainer / Conducted By</label>
            <input
              type="text"
              value={form.trainer}
              onChange={e => setForm(f => ({ ...f, trainer: e.target.value }))}
              className="w-full app-input px-3 py-2.5 placeholder-gray-400 focus:outline-none focus:ring-2 focus:ring-[#1D72B8]"
              placeholder="Trainer name or organization"
            />
          </div>
          <div className="col-span-2">
            <div className="flex flex-wrap items-center justify-between gap-3 mb-1.5">
              <label className="block text-sm font-medium text-gray-700">Validity</label>
              <SwitchToggle
                id="training-no-expiry"
                checked={form.no_expiry}
                onChange={(checked) => setForm(f => ({ ...f, no_expiry: checked }))}
                label="No expiry"
              />
            </div>
            <div className={`grid grid-cols-2 gap-2 ${form.no_expiry ? 'opacity-50 pointer-events-none' : ''}`}>
              <input
                type="number"
                min="0"
                step="any"
                disabled={form.no_expiry}
                value={form.validity_amount}
                onChange={e => setForm(f => ({ ...f, validity_amount: e.target.value }))}
                onWheel={(e) => e.currentTarget.blur()}
                className="w-full min-w-0 app-input px-3 py-2.5 focus:outline-none focus:ring-2 focus:ring-[#1D72B8] disabled:bg-gray-50"
                placeholder="12"
              />
              <select
                disabled={form.no_expiry}
                value={form.validity_unit}
                onChange={e => setForm(f => ({ ...f, validity_unit: e.target.value }))}
                className="w-full min-w-0 app-input px-3 py-2.5 focus:outline-none focus:ring-2 focus:ring-[#1D72B8] disabled:bg-gray-50"
              >
                {VALIDITY_UNITS.map(u => (
                  <option key={u.id} value={u.id}>{u.label}</option>
                ))}
              </select>
            </div>
          </div>
          <div>
            <label className="block text-sm font-medium text-gray-700 mb-1.5">Process Classification</label>
            <select
              value={form.process_classification}
              onChange={e => setForm(f => ({ ...f, process_classification: e.target.value }))}
              className="w-full app-input px-3 py-2.5 focus:outline-none focus:ring-2 focus:ring-[#1D72B8]"
            >
              <option value="">Select classification...</option>
              {form.process_classification && !PROCESS_CLASSIFICATION_OPTIONS.includes(form.process_classification) && (
                <option value={form.process_classification}>{form.process_classification}</option>
              )}
              {PROCESS_CLASSIFICATION_OPTIONS.map(o => <option key={o} value={o}>{o}</option>)}
            </select>
          </div>
          <div>
            <label className="block text-sm font-medium text-gray-700 mb-1.5">CERT/RE-CERT</label>
            <select
              value={form.cert_recert}
              onChange={e => setForm(f => ({ ...f, cert_recert: e.target.value }))}
              className="w-full app-input px-3 py-2.5 focus:outline-none focus:ring-2 focus:ring-[#1D72B8]"
            >
              {CERT_RECERT_OPTIONS.map(s => <option key={s} value={s}>{s}</option>)}
            </select>
          </div>
          <div>
            <label className="block text-sm font-medium text-gray-700 mb-1.5">Passed/Failed</label>
            <select
              value={form.pass_fail}
              onChange={e => setForm(f => ({ ...f, pass_fail: e.target.value }))}
              className="w-full app-input px-3 py-2.5 focus:outline-none focus:ring-2 focus:ring-[#1D72B8]"
            >
              {PASS_FAIL_OPTIONS.map(s => <option key={s} value={s}>{s}</option>)}
            </select>
          </div>
          <div>
            <label className="block text-sm font-medium text-gray-700 mb-1.5">Take</label>
            <select
              value={form.take}
              onChange={e => setForm(f => ({ ...f, take: parseInt(e.target.value) }))}
              className="w-full app-input px-3 py-2.5 focus:outline-none focus:ring-2 focus:ring-[#1D72B8]"
            >
              {TAKE_OPTIONS.map(o => (
                <option key={o.value} value={o.value}>{o.label}</option>
              ))}
            </select>
          </div>
          <div className="col-span-2">
            <label className="block text-sm font-medium text-gray-700 mb-1.5">Remarks</label>
            <select
              value={form.remarks === 'INACTIVE' ? 'INACTIVE' : 'ACTIVE'}
              onChange={e => setForm(f => ({ ...f, remarks: e.target.value }))}
              className="w-full app-input px-3 py-2.5 focus:outline-none focus:ring-2 focus:ring-[#1D72B8]"
            >
              {REMARKS_OPTIONS.map(s => <option key={s} value={s}>{s}</option>)}
            </select>
          </div>
        </div>
        {form.training_date && (
          <div className="mt-4 bg-gray-100/50 rounded-lg p-3">
            <p className="text-xs text-gray-500">
              {form.no_expiry ? (
                <>
                  Calculated expiration: <span className="text-gray-900 font-medium">None</span>
                  {' '}(No expiry)
                </>
              ) : (
                <>
                  Calculated expiration: <span className="text-gray-900 font-medium">
                    {formatDate(calcExpirationPreview(form.training_date, {
                      noExpiry: form.no_expiry,
                      amount: form.validity_amount,
                      unit: form.validity_unit,
                    }))}
                  </span>
                  {' '}({getValidityPreviewLabel({
                    noExpiry: form.no_expiry,
                    amount: form.validity_amount,
                    unit: form.validity_unit,
                  })} from training date)
                </>
              )}
            </p>
          </div>
        )}
        <div className="flex justify-end gap-3 mt-6">
          <button onClick={() => setModalOpen(false)} className="px-4 py-2 text-sm text-gray-500 hover:text-gray-900 bg-gray-100 hover:bg-gray-200 rounded-lg transition-colors">
            Cancel
          </button>
          <button onClick={handleSave} disabled={saving} className="px-4 py-2 text-sm text-white bg-green-600 hover:bg-green-700 disabled:bg-gray-200 disabled:text-gray-400 rounded-lg transition-colors">
            {saving ? 'Saving...' : selected ? 'Update Record' : 'Add Record'}
          </button>
        </div>
      </Modal>

      {/* View Modal */}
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
              { label: 'Take', value: TAKE_OPTIONS.find(o => o.value === selected.take)?.label || `${selected.take || 1}st Take` },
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

      {/* Bulk Archive Confirm */}
      <Modal open={bulkArchiveConfirm} onClose={() => setBulkArchiveConfirm(false)} title="Archive Selected Records" size="sm">
        <p className="text-gray-700 text-sm">
          Archive <span className="font-semibold text-gray-900">{checkedCount} selected record{checkedCount !== 1 ? 's' : ''}</span>?
          {' '}They can be restored from the Archive page.
        </p>
        <div className="flex justify-end gap-3 mt-6">
          <button
            onClick={() => setBulkArchiveConfirm(false)}
            className="px-4 py-2 text-sm text-gray-500 hover:text-gray-900 bg-gray-100 hover:bg-gray-200 rounded-lg transition-colors"
          >
            Cancel
          </button>
          <button
            onClick={handleBulkArchive}
            disabled={bulkArchiving}
            className="inline-flex items-center gap-2 px-4 py-2 text-sm text-white bg-amber-600 hover:bg-amber-500 rounded-lg transition-colors disabled:opacity-60 disabled:cursor-not-allowed"
          >
            <Archive className="h-4 w-4" />
            {bulkArchiving ? 'Archiving…' : `Archive ${checkedCount}`}
          </button>
        </div>
      </Modal>

      {/* Import Result */}
      <Modal open={!!importResult} onClose={() => setImportResult(null)} title="Import Results" size="md">
        {importResult && (
          <>
            <dl className="space-y-2.5">
              {[
                { label: 'Rows read', value: importResult.rows_read },
                { label: 'Employees added', value: importResult.employees_created },
                { label: 'Employees updated', value: importResult.employees_updated },
                { label: 'Training records added', value: importResult.trainings_created },
                { label: 'Row errors', value: importResult.error_count },
              ].map(({ label, value }) => (
                <div key={label} className="flex justify-between gap-4 border-b border-gray-100 pb-2">
                  <dt className="text-sm text-gray-500">{label}</dt>
                  <dd className="text-sm font-medium text-gray-900">{value ?? 0}</dd>
                </div>
              ))}
            </dl>
            {importResult.unrecognized_columns?.length > 0 && (
              <div className="mt-4 rounded-lg border border-amber-200 bg-amber-50 px-3 py-2.5">
                <p className="text-sm text-amber-900">
                  <span className="font-medium">Unrecognized column{importResult.unrecognized_columns.length !== 1 ? 's' : ''} ignored:</span>
                  {' '}
                  {importResult.unrecognized_columns.join(', ')}
                </p>
                <p className="text-xs text-amber-800/80 mt-1">
                  These columns are not in the import template and were skipped.
                </p>
              </div>
            )}
            {importResult.errors?.length > 0 && (
              <div className="mt-4">
                <p className="text-xs font-semibold text-gray-500 uppercase tracking-wider mb-2">
                  Sample errors (first {importResult.errors.length})
                </p>
                <div className="max-h-40 overflow-y-auto space-y-1.5 rounded-lg border border-gray-200 bg-gray-50 p-3">
                  {importResult.errors.map((err, i) => (
                    <p key={i} className="text-xs text-gray-700">
                      Row {err.row}: {err.error}
                    </p>
                  ))}
                </div>
              </div>
            )}
            <div className="flex justify-end mt-6">
              <button
                onClick={() => setImportResult(null)}
                className="px-4 py-2 text-sm text-white bg-[#1D72B8] hover:bg-[#1864a3] rounded-lg transition-colors"
              >
                Done
              </button>
            </div>
          </>
        )}
      </Modal>

      {/* Archive Confirm */}
      <Modal open={!!deleteConfirm} onClose={() => setDeleteConfirm(null)} title="Archive Training Record" size="sm">
        <p className="text-gray-700 text-sm">
          Are you sure you want to archive the training record "<span className="text-gray-900 font-medium">{deleteConfirm?.title}</span>" for <span className="text-gray-900 font-medium">{deleteConfirm?.employee_name}</span>?
          You can restore it from the Archive page.
        </p>
        <div className="flex justify-end gap-3 mt-6">
          <button onClick={() => setDeleteConfirm(null)} className="px-4 py-2 text-sm text-gray-500 hover:text-gray-900 bg-gray-100 hover:bg-gray-200 rounded-lg transition-colors">
            Cancel
          </button>
          <button onClick={() => handleDelete(deleteConfirm.id)} className="px-4 py-2 text-sm text-white bg-amber-600 hover:bg-amber-500 rounded-lg transition-colors">
            Archive
          </button>
        </div>
      </Modal>
    </Layout>
  );
}
