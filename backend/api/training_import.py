"""Parse client training-record Excel exports and upsert employees + trainings."""

from __future__ import annotations

import re
from datetime import date, datetime, timedelta
from decimal import Decimal, InvalidOperation

from django.db import transaction
from openpyxl import load_workbook

from api.models import Employee, Training
from api.utils import calc_expiration, log_audit

HEADER_ALIASES = {
    'id no.': 'employee_id',
    'id no': 'employee_id',
    'employee id': 'employee_id',
    'full name': 'full_name',
    'employment': 'employment_status',
    'employment status': 'employment_status',
    'date hired': 'hire_date',
    'date hired (yyyy-mm-dd)': 'hire_date',
    'date hired (mm/dd/yyyy)': 'hire_date',
    'team': 'team',
    'line': 'line',
    'classification': 'process_classification',
    'training title': 'title',
    'category': 'category',
    'number of takes': 'take',
    'take': 'take',
    'validity (year / months)': 'validity',
    'validity': 'validity',
    'training date': 'training_date',
    'training date (yyyy-mm-dd)': 'training_date',
    'training date (mm/dd/yyyy)': 'training_date',
    'trainer': 'trainer',
    'expiration': 'expiration_date',
    'expiration (yyyy-mm-dd)': 'expiration_date',
    'expiration (mm/dd/yyyy)': 'expiration_date',
    'remarks': 'remarks',
    'factory (1st / 2nd)': 'factory',
    'factory': 'factory',
}

CLASSIFICATION_MAP = {
    'SENSING': 'Sensing',
    'NON SENSING': 'Non-sensing',
    'NON-SENSING': 'Non-sensing',
    'NONSENSING': 'Non-sensing',
}

TAKE_RE = re.compile(r'(\d+)')
VALIDITY_RE = re.compile(
    r'^\s*([\d.]+)\s*(year|years|yr|yrs|month|months|mo|mos)?\s*$',
    re.IGNORECASE,
)
VALIDITY_DAYS_RE = re.compile(
    r'^\s*([\d.]+)\s*(day|days|d|week|weeks|wk|wks)\s*$',
    re.IGNORECASE,
)
NO_EXPIRY_VALIDITY_KEYS = {
    '0', '00', '000', '0.0', '0.00',
    'na', 'none', 'null', 'nil', 'empty',
    'noexpiry', 'noexpiration', 'noexp', 'noexpire', 'noexpirationdate', 'noexpirydate',
    'forever', 'indefinite', 'unlimited', 'lifetime',
    'withoutvalidity', 'novalidity', 'notapplicable',
}


def _norm_header(value) -> str:
    return re.sub(r'\s+', ' ', str(value or '').strip().lower())


def _cell_str(value) -> str:
    if value is None:
        return ''
    if isinstance(value, float) and value.is_integer():
        return str(int(value))
    return str(value).strip()


def parse_excel_date(value):
    if value is None or value == '':
        return None
    if isinstance(value, datetime):
        return value.date()
    if isinstance(value, date):
        return value
    if isinstance(value, (int, float)):
        # Excel serial date (1899-12-30 epoch used by Excel/Windows)
        try:
            return (datetime(1899, 12, 30) + timedelta(days=float(value))).date()
        except (OverflowError, ValueError):
            return None
    text = _cell_str(value)
    if not text:
        return None
    try:
        return date.fromisoformat(text[:10])
    except ValueError:
        pass
    # Display/export format: MM/DD/YYYY
    mdy = re.match(r'^(\d{1,2})/(\d{1,2})/(\d{4})$', text)
    if mdy:
        month, day, year = int(mdy.group(1)), int(mdy.group(2)), int(mdy.group(3))
        try:
            return date(year, month, day)
        except ValueError:
            return None
    try:
        return (datetime(1899, 12, 30) + timedelta(days=float(text))).date()
    except (OverflowError, ValueError):
        return None


def parse_full_name(full_name: str):
    full_name = (full_name or '').strip()
    if not full_name:
        return '', '', '', ''

    if ',' in full_name:
        last_name, rest = full_name.split(',', 1)
        parts = rest.strip().split()
        first_name = parts[0] if parts else ''
        middle_initial = ''
        if len(parts) > 1:
            middle_initial = parts[1][0].upper()
        return last_name.strip(), first_name, middle_initial, full_name

    parts = full_name.split()
    if len(parts) == 1:
        return parts[0], parts[0], '', full_name
    first_name = parts[0]
    last_name = parts[-1]
    middle_initial = parts[1][0].upper() if len(parts) > 2 else ''
    return last_name, first_name, middle_initial, full_name


def parse_take(value) -> int:
    text = _cell_str(value).upper()
    if not text:
        return 1
    match = TAKE_RE.search(text)
    if match:
        take = int(match.group(1))
        return take if take > 0 else 1
    return 1


def _compact_key(value: str) -> str:
    return re.sub(r'[^a-z0-9]', '', (value or '').lower())


def is_no_expiry_validity(value) -> bool:
    if value is None:
        return True
    if isinstance(value, (int, float)) and float(value) == 0:
        return True
    text = _cell_str(value)
    if not text:
        return True
    key = _compact_key(text)
    if not key:
        return True  # "-", "--", etc.
    return key in NO_EXPIRY_VALIDITY_KEYS


def parse_validity(value):
    """Return (months, days, no_expiry). months=0 + no_expiry means never expires."""
    if is_no_expiry_validity(value):
        return 0, None, True

    text = _cell_str(value)

    days_match = VALIDITY_DAYS_RE.match(text)
    if days_match:
        try:
            amount = float(Decimal(days_match.group(1)))
        except (InvalidOperation, ValueError):
            return 0, None, True
        unit = days_match.group(2).lower()
        if unit.startswith('w'):
            amount *= 7
        if amount <= 0:
            return 0, None, True
        return None, int(round(amount)), False

    match = VALIDITY_RE.match(text)
    if not match:
        return None, None, False
    try:
        amount = Decimal(match.group(1))
    except (InvalidOperation, ValueError):
        return None, None, False
    unit = (match.group(2) or 'months').lower()
    if unit.startswith('y'):
        amount = amount * 12
    try:
        months = float(amount)
    except (InvalidOperation, ValueError):
        return None, None, False
    if months <= 0:
        return 0, None, True
    return months, None, False


def parse_validity_months(value):
    months, _days, no_expiry = parse_validity(value)
    if no_expiry:
        return 0
    return months


def map_classification(value: str) -> str:
    raw = _cell_str(value)
    if not raw:
        return ''
    mapped = CLASSIFICATION_MAP.get(raw.upper())
    if mapped:
        return mapped
    # Title-case common variants already matching UI options
    for option in (
        'Beginner', 'Basic', 'Expert', 'Advanced', 'Non-sensing', 'Sensing',
        'Critical', 'Difficult', 'Easy', 'Special',
    ):
        if raw.lower() == option.lower():
            return option
    return raw


def _format_team_suffix(suffix: str) -> str:
    s = (suffix or '').strip()
    if not s:
        return ''
    if re.fullmatch(r'[A-Za-z0-9]{1,3}', s):
        return s.upper()
    return ' '.join(w[:1].upper() + w[1:].lower() for w in s.split())


def canonicalize_team(value) -> str:
    """Normalize 'A', 'Team A', 'team-a' → 'TEAM A'."""
    raw = _cell_str(value)
    if not raw:
        return ''
    team_match = re.match(r'^team\s*[-_:.]?\s*(.+)$', raw, re.IGNORECASE)
    if team_match:
        suffix = _format_team_suffix(team_match.group(1))
        return f'TEAM {suffix}' if suffix else 'TEAM'
    if re.fullmatch(r'[A-Za-z0-9]{1,3}', raw):
        return f'TEAM {raw.upper()}'
    return raw


def _team_sort_key(team: str):
    t = team or ''
    if t.startswith('TEAM '):
        return (0, t)
    if re.match(r'^team\b', t, re.IGNORECASE):
        return (1, t)
    return (2, t)


def _prefer_team_spellings(teams: list[str]) -> list[str]:
    return sorted(teams, key=_team_sort_key)


def map_team(value, known_teams: list[str] | None = None) -> str:
    raw = _cell_str(value)
    if not raw:
        return ''
    known = _prefer_team_spellings(list(known_teams or []))
    aliases = {}
    for team in known:
        key = _compact_key(team)
        if key and key not in aliases:
            aliases[key] = team
        m = re.match(r'^team\s*[-_:.]?\s*(.+)$', team or '', re.IGNORECASE)
        if m:
            suffix_key = _compact_key(m.group(1))
            if suffix_key and suffix_key not in aliases:
                aliases[suffix_key] = team

    raw_key = _compact_key(raw)
    if raw_key in aliases:
        return canonicalize_team(aliases[raw_key])
    for team in known:
        if _compact_key(team) == raw_key:
            return canonicalize_team(team)

    canonical = canonicalize_team(raw)
    can_key = _compact_key(canonical)
    if can_key in aliases:
        return canonicalize_team(aliases[can_key])
    for team in known:
        if _compact_key(team) == can_key:
            return canonicalize_team(team)
    return canonical


def _map_headers(header_row) -> dict:
    mapping = {}
    for idx, cell in enumerate(header_row):
        key = HEADER_ALIASES.get(_norm_header(cell))
        if key and key not in mapping:
            mapping[key] = idx
    return mapping


def _unrecognized_headers(header_row) -> list[str]:
    """Return non-blank header labels that are not in HEADER_ALIASES (preserve order)."""
    seen = set()
    out = []
    for cell in header_row or ():
        label = _cell_str(cell)
        if not label:
            continue
        if HEADER_ALIASES.get(_norm_header(cell)):
            continue
        if label in seen:
            continue
        seen.add(label)
        out.append(label)
    return out


def _row_dict(values, header_map) -> dict:
    data = {}
    for key, idx in header_map.items():
        data[key] = values[idx] if idx < len(values) else None
    return data


def read_import_rows(file_obj) -> tuple[list[dict], list[str]]:
    wb = load_workbook(file_obj, read_only=True, data_only=True)
    try:
        ws = wb.active
        rows_iter = ws.iter_rows(values_only=True)
        try:
            header_row = next(rows_iter)
        except StopIteration:
            raise ValueError('The Excel file is empty.')

        header_map = _map_headers(header_row)
        unrecognized_columns = _unrecognized_headers(header_row)
        required = {'employee_id', 'title', 'training_date'}
        missing = required - set(header_map)
        if missing:
            labels = {
                'employee_id': 'ID NO.',
                'title': 'TRAINING TITLE',
                'training_date': 'TRAINING DATE',
            }
            raise ValueError(
                'Missing required column(s): '
                + ', '.join(labels[m] for m in sorted(missing))
            )

        parsed = []
        for excel_row_num, values in enumerate(rows_iter, start=2):
            if values is None or all(v is None or str(v).strip() == '' for v in values):
                continue
            raw = _row_dict(list(values), header_map)
            employee_id = _cell_str(raw.get('employee_id'))
            title = _cell_str(raw.get('title'))
            if not employee_id and not title:
                continue
            parsed.append({'row': excel_row_num, **raw, 'employee_id': employee_id, 'title': title})
        return parsed, unrecognized_columns
    finally:
        wb.close()


def import_training_records(file_obj, user) -> dict:
    rows, unrecognized_columns = read_import_rows(file_obj)
    if not rows:
        raise ValueError('No data rows found in the Excel file.')

    errors = []
    employee_payloads = {}  # employee_id -> attrs (last wins)

    for item in rows:
        emp_code = item['employee_id']
        if not emp_code:
            errors.append({'row': item['row'], 'error': 'Missing ID NO.'})
            continue

        full_name = _cell_str(item.get('full_name'))
        last_name, first_name, middle_initial, normalized_name = parse_full_name(full_name)
        if not normalized_name:
            normalized_name = emp_code
            last_name = emp_code
            first_name = emp_code

        employee_payloads[emp_code] = {
            'employee_id': emp_code,
            'last_name': last_name or emp_code,
            'first_name': first_name or emp_code,
            'middle_initial': middle_initial,
            'full_name': normalized_name,
            'factory': _cell_str(item.get('factory')),
            'line': _cell_str(item.get('line')),
            'team': item.get('team'),  # normalized below with known teams
            'employment_status': _cell_str(item.get('employment_status')),
            'hire_date': parse_excel_date(item.get('hire_date')),
            'status': 'active',
        }

    known_teams = list(
        Employee.objects.exclude(team='')
        .exclude(team__isnull=True)
        .values_list('team', flat=True)
        .distinct()
    )
    known_teams = list({
        *known_teams,
        *(canonicalize_team(attrs['team']) for attrs in employee_payloads.values()),
    })
    known_teams = [t for t in known_teams if t]
    for attrs in employee_payloads.values():
        attrs['team'] = map_team(attrs['team'], known_teams)

    existing = {
        e.employee_id: e
        for e in Employee.objects.filter(employee_id__in=employee_payloads.keys())
    }

    to_create = []
    to_update = []
    for code, attrs in employee_payloads.items():
        emp = existing.get(code)
        if emp is None:
            to_create.append(Employee(**attrs))
            continue

        changed = False
        for field, value in attrs.items():
            if field == 'employee_id':
                continue
            if value in (None, '') and field != 'hire_date':
                continue
            if getattr(emp, field) != value:
                setattr(emp, field, value)
                changed = True
        if changed:
            to_update.append(emp)

    with transaction.atomic():
        if to_create:
            Employee.objects.bulk_create(to_create, batch_size=500)
        if to_update:
            Employee.objects.bulk_update(
                to_update,
                [
                    'last_name', 'first_name', 'middle_initial', 'full_name',
                    'factory', 'line', 'team', 'employment_status', 'hire_date', 'status',
                ],
                batch_size=500,
            )

        employees = {
            e.employee_id: e
            for e in Employee.objects.filter(employee_id__in=employee_payloads.keys())
        }

        existing_keys = {
            (t.employee_id, t.title, t.training_date, t.take)
            for t in Training.objects.filter(
                is_archived=False,
                employee_id__in=[e.id for e in employees.values()],
            ).only('employee_id', 'title', 'training_date', 'take')
        }

        trainings_to_create = []
        skipped_duplicates = 0
        seen_in_file = set()

        for item in rows:
            emp_code = item['employee_id']
            title = item['title']
            if not emp_code or not title:
                if emp_code or title:
                    errors.append({
                        'row': item['row'],
                        'error': 'Missing ID NO. or TRAINING TITLE',
                    })
                continue

            employee = employees.get(emp_code)
            if not employee:
                errors.append({'row': item['row'], 'error': f'Employee {emp_code} could not be created'})
                continue

            training_date = parse_excel_date(item.get('training_date'))
            if not training_date:
                errors.append({'row': item['row'], 'error': 'Invalid or missing TRAINING DATE'})
                continue

            take = parse_take(item.get('take'))
            key = (employee.id, title, training_date, take)
            if key in existing_keys or key in seen_in_file:
                skipped_duplicates += 1
                continue
            seen_in_file.add(key)

            validity_months, validity_days, no_expiry = parse_validity(item.get('validity'))
            expiration_raw = item.get('expiration_date')
            expiration_date = (
                None if is_no_expiry_validity(expiration_raw)
                else parse_excel_date(expiration_raw)
            )

            if no_expiry:
                validity_blank = not _cell_str(item.get('validity'))
                if validity_blank and expiration_date:
                    # Blank validity + explicit expiration → keep the date
                    validity_months = None
                    validity_days = None
                else:
                    validity_months = 0
                    validity_days = None
                    expiration_date = None
            elif expiration_date is None and (validity_months is not None or validity_days is not None):
                expiration_date = calc_expiration(
                    training_date,
                    validity_months=validity_months,
                    validity_days=validity_days,
                )

            trainings_to_create.append(Training(
                employee=employee,
                title=title,
                category=_cell_str(item.get('category')),
                training_date=training_date,
                trainer=_cell_str(item.get('trainer')),
                validity_months=validity_months,
                validity_days=validity_days,
                expiration_date=expiration_date,
                process_classification=map_classification(item.get('process_classification')),
                remarks=_cell_str(item.get('remarks')),
                worker_line_status='Floating',
                take=take,
                created_by_id=getattr(user, 'id', None),
            ))

        created_count = 0
        if trainings_to_create:
            # bulk_create in batches; ignore_conflicts not needed due to de-dupe above
            for i in range(0, len(trainings_to_create), 1000):
                batch = trainings_to_create[i:i + 1000]
                Training.objects.bulk_create(batch, batch_size=1000)
                created_count += len(batch)

    log_audit(
        user,
        'IMPORT',
        'trainings',
        None,
        (
            f'Imported trainings: {created_count} created, '
            f'{len(to_create)} employees added, {len(to_update)} employees updated, '
            f'{skipped_duplicates} duplicates skipped, {len(errors)} row errors'
        ),
    )

    return {
        'rows_read': len(rows),
        'employees_created': len(to_create),
        'employees_updated': len(to_update),
        'trainings_created': created_count,
        'duplicates_skipped': skipped_duplicates,
        'errors': errors[:50],
        'error_count': len(errors),
        'unrecognized_columns': unrecognized_columns,
    }
