import datetime

from django.db.models import Count, Q
from rest_framework.decorators import api_view, permission_classes
from rest_framework.permissions import AllowAny
from rest_framework.response import Response

from api.models import Employee, Training
from api.serializers import TrainingListSerializer
from api.utils import days_from_today, today


@api_view(['GET'])
@permission_classes([AllowAny])
def public_trainings(request):
    """Public read-only training records list with the same filters as staff Training Records."""
    qs = Training.objects.select_related('employee').filter(
        is_archived=False,
        employee__status='active',
    )

    factory = request.query_params.get('factory')
    line = request.query_params.get('line')
    team = request.query_params.get('team')
    category = request.query_params.get('category')
    title = request.query_params.get('title')
    take = request.query_params.get('take')
    date_from = request.query_params.get('date_from')
    date_to = request.query_params.get('date_to')
    expiry_from = request.query_params.get('expiry_from')
    expiry_to = request.query_params.get('expiry_to')
    search = request.query_params.get('search')

    if factory:
        qs = qs.filter(employee__factory=factory)
    if line:
        qs = qs.filter(employee__line__icontains=line)
    if team:
        qs = qs.filter(employee__team=team)
    if category:
        qs = qs.filter(category=category)
    if title:
        qs = qs.filter(title__icontains=title)
    if take:
        qs = qs.filter(take=int(take))
    if date_from:
        qs = qs.filter(training_date__gte=date_from)
    if date_to:
        qs = qs.filter(training_date__lte=date_to)
    if expiry_from:
        qs = qs.filter(expiration_date__isnull=False, expiration_date__gte=expiry_from)
    if expiry_to:
        qs = qs.filter(expiration_date__isnull=False, expiration_date__lte=expiry_to)
    if search:
        qs = qs.filter(
            Q(employee__full_name__icontains=search)
            | Q(employee__employee_id__icontains=search)
            | Q(title__icontains=search)
            | Q(employee__line__icontains=search)
        )

    current = today()
    in10 = days_from_today(10)
    if request.query_params.get('expired') == 'true':
        qs = qs.filter(expiration_date__isnull=False, expiration_date__lt=current)
    elif request.query_params.get('expiring_soon') == 'true':
        qs = qs.filter(
            expiration_date__isnull=False,
            expiration_date__gte=current,
            expiration_date__lte=in10,
        )
    elif request.query_params.get('no_expiry') == 'true':
        qs = qs.filter(expiration_date__isnull=True)

    # Optional Electron-only fields when present on the model / DB
    cert_recert = request.query_params.get('cert_recert')
    pass_fail = request.query_params.get('pass_fail')
    if cert_recert and hasattr(Training, 'cert_recert'):
        qs = qs.filter(cert_recert=cert_recert)
    if pass_fail and hasattr(Training, 'pass_fail'):
        qs = qs.filter(pass_fail=pass_fail)

    return Response(
        TrainingListSerializer(
            qs.order_by('-training_date', '-id'),
            many=True,
        ).data
    )


@api_view(['GET'])
@permission_classes([AllowAny])
def public_filters(request):
    lines = list(
        Employee.objects.filter(status='active')
        .exclude(line='')
        .values_list('line', flat=True)
        .distinct()
        .order_by('line')
    )
    teams = list(
        Employee.objects.filter(status='active')
        .exclude(team='')
        .values_list('team', flat=True)
        .distinct()
        .order_by('team')
    )
    return Response({'lines': lines, 'teams': teams})


@api_view(['GET'])
@permission_classes([AllowAny])
def public_employees(request):
    qs = Employee.objects.all()
    status_filter = request.query_params.get('status')
    team = request.query_params.get('team')
    employment_status = request.query_params.get('employment_status')
    search = request.query_params.get('search')
    training_title = request.query_params.get('training_title')
    expiry_from = request.query_params.get('expiry_from')
    expiry_to = request.query_params.get('expiry_to')
    cert_status = request.query_params.get('cert_status')  # expired | expiring30 | expiring60

    if status_filter:
        qs = qs.filter(status=status_filter)
    else:
        qs = qs.filter(status='active')
    if team:
        qs = qs.filter(team=team)
    if employment_status:
        qs = qs.filter(employment_status=employment_status)
    if search:
        qs = qs.filter(
            Q(full_name__icontains=search) | Q(employee_id__icontains=search)
        )

    # Training title — keep only employees who have at least one matching training
    if training_title:
        qs = qs.filter(
            trainings__title__icontains=training_title,
            trainings__is_archived=False,
        ).distinct()

    # Expiration date range filter — the SAME training must fall within the range
    current = today()
    if expiry_from or expiry_to:
        exp_q = Q(
            trainings__is_archived=False,
            trainings__expiration_date__isnull=False,
        )
        if expiry_from:
            exp_q &= Q(trainings__expiration_date__gte=expiry_from)
        if expiry_to:
            exp_q &= Q(trainings__expiration_date__lte=expiry_to)
        qs = qs.filter(exp_q).distinct()

    # Cert status shortcut filters
    if cert_status == 'expired':
        qs = qs.filter(
            trainings__is_archived=False,
            trainings__expiration_date__isnull=False,
            trainings__expiration_date__lt=current,
        ).distinct()
    elif cert_status == 'expiring30':
        in30 = current + datetime.timedelta(days=30)
        qs = qs.filter(
            trainings__is_archived=False,
            trainings__expiration_date__isnull=False,
            trainings__expiration_date__gte=current,
            trainings__expiration_date__lte=in30,
        ).distinct()
    elif cert_status == 'expiring60':
        in60 = current + datetime.timedelta(days=60)
        qs = qs.filter(
            trainings__is_archived=False,
            trainings__expiration_date__isnull=False,
            trainings__expiration_date__gte=current,
            trainings__expiration_date__lte=in60,
        ).distinct()

    rows = qs.annotate(
        total_trainings=Count('trainings', filter=Q(trainings__is_archived=False)),
        expired_count=Count(
            'trainings',
            filter=Q(
                trainings__is_archived=False,
                trainings__expiration_date__isnull=False,
                trainings__expiration_date__lt=current,
            ),
        ),
    ).order_by('full_name').values(
        'id', 'employee_id', 'full_name', 'factory', 'line', 'team',
        'employment_status', 'hire_date', 'status',
        'total_trainings', 'expired_count',
    )

    return Response(list(rows))


@api_view(['GET'])
@permission_classes([AllowAny])
def public_training_titles(request):
    """Return distinct training titles for the public filter dropdown."""
    titles = list(
        Training.objects.filter(is_archived=False)
        .exclude(title='')
        .values_list('title', flat=True)
        .distinct()
        .order_by('title')
    )
    return Response(titles)


@api_view(['GET'])
@permission_classes([AllowAny])
def public_employee_trainings(request, pk):
    try:
        employee = Employee.objects.get(pk=pk)
    except Employee.DoesNotExist:
        return Response({'error': 'Employee not found'}, status=404)

    trainings = Training.objects.filter(employee=employee, is_archived=False)
    current = today()

    # Mirror the directory's record-level filters so the history only shows
    # the records that made this employee match.
    training_title = request.query_params.get('training_title')
    expiry_from = request.query_params.get('expiry_from')
    expiry_to = request.query_params.get('expiry_to')
    cert_status = request.query_params.get('cert_status')

    if training_title:
        trainings = trainings.filter(title__icontains=training_title)
    if expiry_from:
        trainings = trainings.filter(
            expiration_date__isnull=False,
            expiration_date__gte=expiry_from,
        )
    if expiry_to:
        trainings = trainings.filter(
            expiration_date__isnull=False,
            expiration_date__lte=expiry_to,
        )
    if cert_status == 'expired':
        trainings = trainings.filter(
            expiration_date__isnull=False,
            expiration_date__lt=current,
        )
    elif cert_status == 'expiring30':
        trainings = trainings.filter(
            expiration_date__isnull=False,
            expiration_date__gte=current,
            expiration_date__lte=current + datetime.timedelta(days=30),
        )
    elif cert_status == 'expiring60':
        trainings = trainings.filter(
            expiration_date__isnull=False,
            expiration_date__gte=current,
            expiration_date__lte=current + datetime.timedelta(days=60),
        )

    trainings = trainings.order_by('-training_date')

    in10 = current + datetime.timedelta(days=10)

    rows = []
    for t in trainings:
        if t.expiration_date is None:
            cert_status = 'valid'
        elif t.expiration_date < current:
            cert_status = 'expired'
        elif t.expiration_date <= in10:
            cert_status = 'expiring'
        else:
            cert_status = 'valid'

        rows.append({
            'id': t.id,
            'title': t.title,
            'category': t.category,
            'training_date': str(t.training_date),
            'trainer': t.trainer,
            'validity_months': t.validity_months,
            'expiration_date': str(t.expiration_date) if t.expiration_date else None,
            'worker_line_status': t.worker_line_status,
            'take': t.take,
            'process_classification': t.process_classification,
            'remarks': t.remarks,
            'cert_status': cert_status,
        })

    return Response({
        'employee': {
            'id': employee.id,
            'employee_id': employee.employee_id,
            'full_name': employee.full_name,
            'factory': employee.factory,
            'line': employee.line,
            'team': employee.team,
            'position': employee.position,
            'employment_status': employee.employment_status,
            'hire_date': str(employee.hire_date) if employee.hire_date else None,
        },
        'trainings': rows,
    })
