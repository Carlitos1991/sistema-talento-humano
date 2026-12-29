import datetime as dt
import math
from decimal import Decimal

from dateutil.relativedelta import relativedelta
from django.db import transaction

from contract.models import ManagementPeriod
from core.exceptions import DomainError
from institution.models import AdministrativeUnit
from permitrequest.models import PermitRequest, PermitType
from .models import (
    EmployeeVacationBalance,
    VacationPeriod,
    FACTOR_DAY,
    FACTOR_HOUR,
    FACTOR_MINUTE, VacationNotification, VacationScheduleItem, ScheduleDiscrepancyRequest,
)

PROPORTIONAL_DAY = Decimal('0.40')
PROPORTIONAL_HOUR = Decimal('0.05')
PROPORTIONAL_MINUTE = Decimal('0.00083333')
LOSEP_MAX_CARRIED_DAYS = Decimal('60.00')
CT_MAX_PERIODS = 3
LOSEP_MAX_PERIODS = 2

MONTH_NAMES = {
    1: 'Enero', 2: 'Febrero', 3: 'Marzo', 4: 'Abril',
    5: 'Mayo', 6: 'Junio', 7: 'Julio', 8: 'Agosto',
    9: 'Septiembre', 10: 'Octubre', 11: 'Noviembre', 12: 'Diciembre'
}


def calculate_permit_discount(days: int = 0, hours: int = 0, minutes: int = 0):
    if days > 0:
        value_discount = Decimal(str(days)) * FACTOR_DAY
        proportional_discount = Decimal(str(days)) * PROPORTIONAL_DAY
    else:
        value_discount = (
                (Decimal(str(hours)) * FACTOR_HOUR)
                + (Decimal(str(minutes)) * FACTOR_MINUTE)
        )
        proportional_discount = (
                (Decimal(str(hours)) * PROPORTIONAL_HOUR)
                + (Decimal(str(minutes)) * PROPORTIONAL_MINUTE)
        )
    return value_discount, proportional_discount, (value_discount + proportional_discount)


def build_continuous_service_blocks(employee, reference_date: dt.date):
    """
    Agrupa los contratos válidos (excluye Servicios Profesionales) en tramos continuos.
    Si hay un corte > 1 día entre contratos, inicia un nuevo tramo.
    """
    contracts = (
        ManagementPeriod.objects
        .filter(employee=employee)
        .exclude(contract_type__code__icontains='SERVICIOS_PROFESIONALES')
        .exclude(contract_type__name__icontains='SERVICIOS PROFESIONALES')
        .exclude(status__code__icontains='ANULADO')
        .order_by('start_date', 'id')
    )

    blocks = []
    gaps = []

    for contract in contracts:
        start = contract.start_date
        if not start or start > reference_date:
            continue
        end = min(contract.end_date, reference_date) if contract.end_date else reference_date

        if not blocks:
            blocks.append({'start': start, 'end': end, 'contracts_count': 1})
            continue

        prev = blocks[-1]
        gap_days = (start - prev['end']).days
        if gap_days <= 1:
            prev['end'] = max(prev['end'], end)
            prev['contracts_count'] += 1
        else:
            gaps.append({'from': prev['end'], 'to': start, 'days': gap_days - 1})
            blocks.append({'start': start, 'end': end, 'contracts_count': 1})

    return blocks, gaps


def get_anniversary_cycle_bounds(anchor_date: dt.date, reference_date: dt.date):
    """Calcula el ciclo anual por aniversario respetando fin de mes (28/29 feb)."""
    if reference_date < anchor_date:
        return anchor_date, anchor_date + relativedelta(years=1), 0, 0

    completed_years = relativedelta(reference_date, anchor_date).years
    cycle_start = anchor_date + relativedelta(years=completed_years)
    cycle_end = anchor_date + relativedelta(years=completed_years + 1)

    completed_months = 0
    for m in range(1, 13):
        if reference_date >= cycle_start + relativedelta(months=m):
            completed_months = m
        else:
            break

    return cycle_start, cycle_end, completed_years, completed_months


def _annual_days_for_year_index(is_ct: bool, year_index: int) -> Decimal:
    """year_index es el número de año cumplido (1, 2, 3...)."""
    if not is_ct:
        return Decimal('30.00')
    bonus = min(max(year_index - 5, 0), 15)
    return Decimal('15.00') + Decimal(str(bonus))


def preview_initial_vacation_calculation(employee, reference_date: dt.date | None = None) -> dict:
    """
    Ejecuta el cálculo inicial en modo lectura (dry-run) desde el historial contractual.
    """
    today = reference_date or dt.date.today()
    blocks, gaps = build_continuous_service_blocks(employee, today)

    if not blocks:
        raise DomainError(
            'El empleado no tiene contratos laborales válidos para calcular vacaciones.'
        )

    anchor_date = blocks[-1]['start']
    is_ct, base_annual, monthly_factor = get_vacation_regime_info(employee)
    monthly_rate = Decimal(str(monthly_factor))

    cycle_start, cycle_end, completed_years, completed_months = get_anniversary_cycle_bounds(
        anchor_date, today
    )

    raw_carried, capped_carried, was_capped = compute_carried_over_cap(is_ct, completed_years)
    max_carried_cap = Decimal('45.00') if is_ct else LOSEP_MAX_CARRIED_DAYS

    current_year_index = completed_years + 1
    current_annual_ceiling = _annual_days_for_year_index(is_ct, current_year_index)
    accrued_days = min(Decimal(str(completed_months)) * monthly_rate, current_annual_ceiling)

    personal_permit_type = PermitType.objects.filter(name='Personales', is_active=True).first()
    existing_permits = PermitRequest.objects.none()
    current_permit_days = Decimal('0.00')
    period_rows = build_initial_period_rows(
        employee=employee,
        blocks=blocks,
        is_ct=is_ct,
        monthly_rate=monthly_rate,
        reference_date=today,
    )

    if personal_permit_type:
        existing_permits = PermitRequest.objects.filter(
            employee=employee,
            permit_type=personal_permit_type,
            status='APPROVED',
            start_date__gte=cycle_start,
            start_date__lte=today,
        )
        for p in existing_permits:
            _, _, total_disc = calculate_permit_discount(
                days=p.days or 0,
                hours=p.hours or 0,
                minutes=p.minutes or 0,
            )
            current_permit_days += total_disc

    available_for_permits = max(accrued_days - current_permit_days, Decimal('0.00'))
    total_months_in_block = completed_years * 12 + completed_months

    return {
        'anchor_date': anchor_date,
        'period_name': f'{cycle_start.year}-{cycle_end.year}',
        'cycle_start': cycle_start,
        'cycle_end': cycle_end,
        'is_ct': is_ct,
        'regime_label': 'Código del Trabajo (Trabajador)' if is_ct else 'LOSEP (Empleado)',
        'monthly_rate': monthly_rate,
        'completed_years': completed_years,
        'completed_months': completed_months,
        'blocks': blocks,
        'gaps': gaps,
        'period_rows': period_rows,
        'annual_ceiling': current_annual_ceiling,
        'raw_carried_days': raw_carried,
        'carried_over_days': capped_carried,
        'max_carried_cap': max_carried_cap,
        'was_capped': was_capped,
        'accrued_days': accrued_days,
        'current_permit_days': current_permit_days,
        'existing_permits_count': existing_permits.count(),
        'available_for_permits': available_for_permits,
        'is_liquidation_eligible': total_months_in_block >= 11,
    }


def compute_carried_over_cap(is_ct: bool, completed_years: int) -> tuple[Decimal, Decimal, bool]:
    """
    Calcula (raw_carried, capped_carried, was_capped).
    - LOSEP: máximo 60 días considerando exclusivamente los 2 últimos periodos anuales.
    - Código del Trabajo: máximo 3 últimos periodos anuales.
    """
    if completed_years <= 0:
        return Decimal('0.00'), Decimal('0.00'), False

    if is_ct:
        start_idx = max(1, completed_years - CT_MAX_PERIODS + 1)
        raw_carried = sum(
            (_annual_days_for_year_index(True, idx) for idx in range(1, completed_years + 1)),
            Decimal('0.00'),
        )
        capped_carried = sum(
            (_annual_days_for_year_index(True, idx) for idx in range(start_idx, completed_years + 1)),
            Decimal('0.00'),
        )
        return raw_carried, capped_carried, completed_years > CT_MAX_PERIODS

    # LOSEP: tope de 60 días en los 2 últimos periodos
    raw_carried = Decimal(str(completed_years)) * Decimal('30.00')
    periods_counted = min(completed_years, LOSEP_MAX_PERIODS)
    capped_carried = min(Decimal(str(periods_counted)) * Decimal('30.00'), LOSEP_MAX_CARRIED_DAYS)
    return raw_carried, capped_carried, completed_years > LOSEP_MAX_PERIODS or raw_carried > LOSEP_MAX_CARRIED_DAYS


@transaction.atomic
def confirm_initial_vacation_calculation(
        employee,
        actor,
        carried_over_days: Decimal | None = None,
        accrued_days: Decimal | None = None,
        current_permit_days: Decimal | None = None,
        adjustment_note: str = '',
        reference_date: dt.date | None = None,
):
    data = preview_initial_vacation_calculation(employee, reference_date=reference_date)
    today = reference_date or dt.date.today()

    period, _ = VacationPeriod.objects.get_or_create(
        name=data['period_name'],
        defaults={'is_active': True},
    )
    if EmployeeVacationBalance.objects.filter(employee=employee, period=period).exists():
        raise DomainError(f'El empleado ya tiene un saldo registrado para el periodo {period.name}.')

    final_carried = carried_over_days if carried_over_days is not None else data['carried_over_days']
    final_accrued = accrued_days if accrued_days is not None else data['accrued_days']
    final_permits = current_permit_days if current_permit_days is not None else data['current_permit_days']

    is_manual = (
            final_carried != data['carried_over_days']
            or final_accrued != data['accrued_days']
            or final_permits != data['current_permit_days']
    )
    if is_manual and not adjustment_note.strip():
        raise DomainError('Debe registrar una nota final al modificar los valores sugeridos.', field='adjustment_note')

    available_current = max(final_accrued - final_permits, Decimal('0.00'))
    max_total_cap = Decimal('45.00') if data['is_ct'] else LOSEP_MAX_CARRIED_DAYS
    raw_total = final_carried + available_current
    capped_total = min(raw_total, max_total_cap)

    note_suffix = f' Nota final: {adjustment_note.strip()}' if adjustment_note.strip() else ''
    origin_tag = 'AJUSTADO MANUALMENTE' if is_manual else 'AUTOMÁTICO'

    return EmployeeVacationBalance.objects.create(
        employee=employee,
        period=period,
        is_active=True,
        total_days=data['annual_ceiling'],
        additional_days=final_carried,
        carried_over_days=final_carried,
        accrued_days=final_accrued,
        current_permit_days=final_permits,
        permit_days=final_permits,
        balance_days=capped_total,
        last_accrual_month=dt.date(today.year, today.month, 1),
        is_liquidation_eligible=data['is_liquidation_eligible'],
        observation=(
            f"PRIMER CÁLCULO ({origin_tag} - {data['regime_label']}). "
            f"Aniversario: {data['anchor_date'].strftime('%d/%m/%Y')}. "
            f"Sugerido anterior: {data['carried_over_days']:.2f}d | Guardado: {final_carried:.2f}d. "
            f"Devengado: {final_accrued:.2f}d. Permisos ciclo: {final_permits:.2f}d. "
            f"Total con tope: {capped_total:.2f}d.{note_suffix}"
        ),
        created_by=actor,
    )


@transaction.atomic
def generate_vacation_notifications(reference_date: dt.date | None = None) -> int:
    today = reference_date or dt.date.today()
    created_count = 0

    # 1. Alerta 1 mes antes de cumplir el 2.º periodo (LOSEP) o 3.er periodo (CT)
    active_balances = (
        EmployeeVacationBalance.objects
        .filter(is_active=True, employee__is_active=True)
        .select_related('employee__person', 'employee__employment_status', 'employee__institutional_data', 'period')
    )
    for balance in active_balances:
        entry_date = get_real_entry_date(balance.employee)
        if not entry_date:
            continue
        is_ct, base_annual, _ = get_vacation_regime_info(balance.employee)
        cycle_start, cycle_end, completed_years, _ = get_anniversary_cycle_bounds(entry_date, today)
        warning_date = cycle_end - relativedelta(months=1)

        if warning_date <= today < cycle_end:
            max_limit = Decimal(str(base_annual * CT_MAX_PERIODS)) if is_ct else LOSEP_MAX_CARRIED_DAYS
            projected_total = (balance.carried_over_days or Decimal('0.00')) + balance.current_available_for_permits
            projected_at_cycle_end = (
                    (balance.carried_over_days or Decimal('0.00'))
                    + max(Decimal(str(base_annual)) - (balance.current_permit_days or Decimal('0.00')), Decimal('0.00'))
            )
            days_at_risk = max(projected_at_cycle_end - max_limit, Decimal('0.00'))
            # También alerta si ya supera el tope actual
            days_at_risk = max(days_at_risk, max(projected_total - max_limit, Decimal('0.00')))

            if days_at_risk > 0:
                _, created = VacationNotification.objects.get_or_create(
                    employee=balance.employee,
                    balance=balance,
                    notification_type=VacationNotification.NotificationType.EXPIRATION_WARNING,
                    target_date=cycle_end,
                    defaults={
                        'days_at_risk': days_at_risk,
                        'message': (
                            f'Próximo a cumplir {CT_MAX_PERIODS if is_ct else LOSEP_MAX_PERIODS} periodos '
                            f'el {cycle_end.strftime("%d/%m/%Y")}. Si no tramita sus vacaciones, perderá '
                            f'{days_at_risk:.2f} días por exceder el límite de {max_limit:.2f} días.'
                        ),
                    },
                )
                if created:
                    created_count += 1

    # 2. Recordatorio 15 días antes de las vacaciones planificadas
    reminder_date = today + dt.timedelta(days=15)
    upcoming_items = (
        VacationScheduleItem.objects
        .filter(
            start_date=reminder_date,
            status__in=[VacationScheduleItem.ItemStatus.APPROVED, VacationScheduleItem.ItemStatus.PROPOSED],
            employee__is_active=True,
        )
        .select_related('employee__person', 'plan')
    )
    for item in upcoming_items:
        _, created = VacationNotification.objects.get_or_create(
            employee=item.employee,
            schedule_item=item,
            notification_type=VacationNotification.NotificationType.SCHEDULE_REMINDER,
            target_date=item.start_date,
            defaults={
                'days_at_risk': Decimal('0.00'),
                'message': (
                    f'Recordatorio: tiene programado salir de vacaciones del '
                    f'{item.start_date.strftime("%d/%m/%Y")} al {item.end_date.strftime("%d/%m/%Y")} '
                    f'({item.days_quantity} días). Gestione su solicitud con anticipación.'
                ),
            },
        )
        if created:
            created_count += 1

    return created_count


def calculate_earned_days(employee, calculation_date=None):
    """Calculates annual earned vacation days based on labor regime (LOSEP vs Labor Code)."""
    if not employee or not employee.employment_status:
        return Decimal('30.0')

    regime = (employee.employment_status.code or '').upper()
    if any(k in regime for k in ('TRABAJADOR', 'CÓDIGO', 'CODIGO', 'OBRERO')):
        base_days = Decimal('15.0')
        extra_days = Decimal('0.0')
        previous_periods_count = EmployeeVacationBalance.objects.filter(employee=employee).count()
        entry_date = get_real_entry_date(employee)

        if entry_date:
            anniversary_date = calculation_date or dt.date.today()
            years_of_service = relativedelta(anniversary_date, entry_date).years
        else:
            years_of_service = previous_periods_count

        if years_of_service >= 5:
            bonus = min(years_of_service - 4, 15)
            extra_days = Decimal(str(bonus))

        return base_days + extra_days

    return Decimal('30.0')


def get_real_entry_date(employee):
    """Resolves official employee entry date from institutional data or active contract."""
    inst_data = getattr(employee, 'institutional_data', None)
    if inst_data and getattr(inst_data, 'entry_date', None):
        return inst_data.entry_date

    active_contract = ManagementPeriod.objects.filter(
        employee=employee
    ).exclude(
        status__code='FINALIZADO'
    ).exclude(
        contract_type__code='SERVICIOS_PROFESIONALES'
    ).order_by('-start_date').first()

    if active_contract and active_contract.start_date:
        return active_contract.start_date

    return getattr(employee, 'entry_date', None) or getattr(employee.person, 'entry_date', None)


def get_vacation_regime_info(employee):
    """Returns tuple (is_labor_code, base_annual_days, monthly_accrual_factor)."""
    terms = []
    if employee.employment_status:
        terms.append(str(employee.employment_status.code or ''))
        terms.append(str(employee.employment_status.name or ''))

    active_contract = ManagementPeriod.objects.filter(
        employee=employee
    ).exclude(
        status__code='FINALIZADO'
    ).exclude(
        contract_type__code='SERVICIOS_PROFESIONALES'
    ).select_related('contract_type__labor_regime').order_by('-start_date').first()

    if active_contract and active_contract.contract_type:
        c_type = active_contract.contract_type
        terms.extend([str(c_type.code or ''), str(c_type.name or '')])
        if c_type.labor_regime:
            terms.extend([str(c_type.labor_regime.code or ''), str(c_type.labor_regime.name or '')])

    full_text = ' '.join(terms).upper()
    ct_keywords = ('TRABAJADOR', 'OBRERO', 'CODIGO DE TRABAJO', 'CÓDIGO DE TRABAJO', 'CODIGO DEL TRABAJO',
                   'CODIGO_TRABAJO')
    if any(keyword in full_text for keyword in ct_keywords):
        return True, 15, 1.25

    return False, 30, 2.50


def calculate_available_days_for_month(employee, plan_year, target_month):
    """Calculates proportional or full available vacation days up to target_month."""
    entry_date = get_real_entry_date(employee)
    is_ct, base_annual, monthly_factor = get_vacation_regime_info(employee)
    plan_year = int(plan_year)
    target_month = int(target_month)

    if not entry_date:
        return base_annual, base_annual, False, f'{base_annual}'

    if is_ct:
        plan_end = dt.date(plan_year, 12, 31)
        years_completed = relativedelta(plan_end, entry_date).years
        bonus = max(0, years_completed - 5) if years_completed > 5 else 0
        ceiling_days = min(15 + bonus, 30)
    else:
        ceiling_days = 30

    plan_start = dt.date(plan_year, 1, 1)
    if relativedelta(plan_start, entry_date).years >= 1:
        return ceiling_days, ceiling_days, False, f'{ceiling_days}'

    if (entry_date.year > plan_year) or (entry_date.year == plan_year and entry_date.month > target_month):
        return 0, ceiling_days, True, '0'

    total_months_worked = (plan_year - entry_date.year) * 12 + (target_month - entry_date.month)
    if total_months_worked <= 0:
        return 0, ceiling_days, True, '0'

    accrued = min(total_months_worked * monthly_factor, float(ceiling_days))
    display_val = f'{int(accrued)}' if accrued % 1 == 0 else f'{accrued:.1f}'
    allowed_int = math.floor(accrued)
    is_proportional = allowed_int < ceiling_days

    return allowed_int, ceiling_days, is_proportional, display_val


def resolve_scheduling_hierarchy(user, requested_unit_id=None):
    """Resolves root scheduling administrative unit and all recursive descendant IDs."""
    base_unit = None
    if requested_unit_id and (user.is_staff or user.has_perm('vacation.change_vacationscheduleplan')):
        base_unit = AdministrativeUnit.objects.filter(pk=requested_unit_id, is_active=True).first()
    else:
        person = getattr(user, 'person', None)
        user_emp = getattr(person, 'employee_profile', None) if person else None
        if user_emp and user_emp.area:
            base_unit = user_emp.area.get_scheduling_root_unit()

    if not base_unit:
        base_unit = (
                AdministrativeUnit.objects.filter(is_active=True, is_main_unit=True).first()
                or AdministrativeUnit.objects.filter(is_active=True, parent__isnull=True).first()
        )

    unit_ids = []
    if base_unit:
        unit_ids = [base_unit.id]
        queue = [base_unit]
        while queue:
            curr = queue.pop(0)
            children = list(AdministrativeUnit.objects.filter(parent=curr, is_active=True))
            for child in children:
                unit_ids.append(child.id)
                queue.append(child)

    return base_unit, unit_ids


@transaction.atomic
def resolve_schedule_discrepancy(discrepancy, action, target_unit_id=None, admin_note=''):
    """Processes HR resolution or rejection for a schedule discrepancy request."""
    emp = discrepancy.employee
    if action == 'resolve':
        target_unit = None
        if target_unit_id:
            target_unit = AdministrativeUnit.objects.filter(pk=target_unit_id).first()
        elif discrepancy.request_type == ScheduleDiscrepancyRequest.RequestType.MISSING_EMPLOYEE:
            target_unit = discrepancy.unit

        if target_unit:
            emp.area = target_unit
            emp.save(update_fields=['area'])

        discrepancy.status = ScheduleDiscrepancyRequest.Status.RESOLVED
        discrepancy.is_viewed_by_unit = False
        hr_note = f'\n[TH Resuelto]: Reubicado a {emp.area.name}.'
        if admin_note:
            hr_note += f' Nota: {admin_note}'
        discrepancy.observation += hr_note
        discrepancy.save(update_fields=['status', 'is_viewed_by_unit', 'observation', 'updated_at'])
        return f'Novedad resuelta con éxito. {emp.person.full_name} reubicado a {emp.area.name}.'

    if action == 'reject':
        discrepancy.status = ScheduleDiscrepancyRequest.Status.REJECTED
        discrepancy.is_viewed_by_unit = False
        if admin_note:
            discrepancy.observation += f'\n[TH Desestimado]: {admin_note}'
        discrepancy.save(update_fields=['status', 'is_viewed_by_unit', 'observation', 'updated_at'])
        return 'La novedad ha sido desestimada y el funcionario liberado.'

    raise ValueError('Acción no válida.')


def build_initial_period_rows(
        employee,
        blocks: list[dict],
        is_ct: bool,
        monthly_rate: Decimal,
        reference_date: dt.date,
) -> list[dict]:
    """
    Genera una fila por cada periodo anual respetando las fechas reales de inicio y corte
    de cada tramo continuo (ej. 02/01/2018 al 31/12/2018, 08/01/2019 al 07/01/2020).
    """
    personal_permit_type = PermitType.objects.filter(name='Personales', is_active=True).first()
    rows = []
    running_balance = Decimal('0.00')
    max_cap = Decimal('45.00') if is_ct else LOSEP_MAX_CARRIED_DAYS

    for block_idx, block in enumerate(blocks):
        block_start = block['start']
        block_end = min(block['end'], reference_date)
        is_last_block = block_idx == len(blocks) - 1

        cursor_start = block_start
        year_index = 1

        while cursor_start <= block_end:
            next_anniversary = cursor_start + relativedelta(years=1)
            natural_end = next_anniversary - dt.timedelta(days=1)
            period_end = min(natural_end, block_end)
            is_current_cycle = is_last_block and period_end == reference_date and natural_end > reference_date

            annual_days = _annual_days_for_year_index(is_ct, year_index)

            if is_current_cycle:
                completed_months = 0
                for m in range(1, 13):
                    if reference_date >= cursor_start + relativedelta(months=m):
                        completed_months = m
                    else:
                        break
                earned_days = min(Decimal(str(completed_months)) * monthly_rate, annual_days)
            else:
                # Si el periodo terminó en el mismo año natural o cerca de fin de año por corte
                days_span = (period_end - cursor_start).days + 1
                if period_end == natural_end or days_span >= 360:
                    earned_days = annual_days
                else:
                    months_worked = relativedelta(period_end + dt.timedelta(days=1), cursor_start).months + (
                            relativedelta(period_end + dt.timedelta(days=1), cursor_start).years * 12
                    )
                    earned_days = min(Decimal(str(months_worked)) * monthly_rate, annual_days)

            permit_days = Decimal('0.00')
            permits_count = 0
            if personal_permit_type:
                permits_qs = PermitRequest.objects.filter(
                    employee=employee,
                    permit_type=personal_permit_type,
                    status='APPROVED',
                    start_date__gte=cursor_start,
                    start_date__lte=period_end,
                )
                permits_count = permits_qs.count()
                for p in permits_qs:
                    _, _, total_disc = calculate_permit_discount(
                        days=p.days or 0,
                        hours=p.hours or 0,
                        minutes=p.minutes or 0,
                    )
                    permit_days += total_disc

            period_balance = max(earned_days - permit_days, Decimal('0.00'))
            running_balance = min(running_balance + period_balance, max_cap)

            rows.append({
                'row_id': f'p-{block_idx}-{year_index}',
                'period_label': f'{cursor_start.year}/{period_end.year}',
                'start_date': cursor_start,
                'end_date': period_end,
                'start_date_iso': cursor_start.strftime('%Y-%m-%d'),
                'end_date_iso': period_end.strftime('%Y-%m-%d'),
                'earned_days': earned_days.quantize(Decimal('0.01')),
                'permit_days': permit_days.quantize(Decimal('0.01')),
                'permits_count': permits_count,
                'period_balance': period_balance.quantize(Decimal('0.01')),
                'running_balance': running_balance.quantize(Decimal('0.01')),
                'has_cut': not is_last_block,
                'is_current': is_current_cycle,
            })

            cursor_start = next_anniversary
            year_index += 1

    return rows
