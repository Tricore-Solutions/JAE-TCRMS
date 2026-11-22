import re

from django.db import migrations


def _format_team_suffix(suffix: str) -> str:
    s = (suffix or '').strip()
    if not s:
        return ''
    if re.fullmatch(r'[A-Za-z0-9]{1,3}', s):
        return s.upper()
    return ' '.join(w[:1].upper() + w[1:].lower() for w in s.split())


def canonicalize_team(value) -> str:
    raw = str(value or '').strip()
    if not raw:
        return ''
    team_match = re.match(r'^team\s*[-_:.]?\s*(.+)$', raw, re.IGNORECASE)
    if team_match:
        suffix = _format_team_suffix(team_match.group(1))
        return f'TEAM {suffix}' if suffix else 'TEAM'
    if re.fullmatch(r'[A-Za-z0-9]{1,3}', raw):
        return f'TEAM {raw.upper()}'
    return raw


def normalize_teams(apps, schema_editor):
    Employee = apps.get_model('api', 'Employee')
    distinct = (
        Employee.objects.exclude(team='')
        .exclude(team__isnull=True)
        .values_list('team', flat=True)
        .distinct()
    )
    for team in distinct:
        next_team = canonicalize_team(team)
        if next_team and next_team != team:
            Employee.objects.filter(team=team).update(team=next_team)


def noop_reverse(apps, schema_editor):
    pass


class Migration(migrations.Migration):

    dependencies = [
        ('api', '0007_training_validity_days_decimal_months'),
    ]

    operations = [
        migrations.RunPython(normalize_teams, noop_reverse),
    ]
