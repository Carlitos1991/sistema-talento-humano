"""
Capa de Servicios para el Módulo Institucional (SIGETH).
Encapsula cálculos jerárquicos, estadísticas consolidadas y exportación de reportes.
"""
from django.core.cache import cache
from django.db import transaction
from django.db.models import Q, F, Count, Case, When, IntegerField
from openpyxl import Workbook
from openpyxl.styles import Font, Alignment, PatternFill
from openpyxl.utils import get_column_letter

from core.exceptions import DomainError
from employee.models import Employee
from .models import (
    AdministrativeUnit,
    OrganizationalLevel,
    Deliverable,
)
from .selectors import (
    get_descendant_unit_ids,
    get_active_levels_for_stats,
    get_unit_stats_counts,
)


def invalidate_level_stats_cache():
    cache.delete('level_stats')


def build_level_stats_payload():
    cached = cache.get('level_stats')
    if cached:
        return cached

    levels = get_active_levels_for_stats(limit=5)
    colors = ['color-one', 'color-two', 'color-three', 'color-four', 'color-five']
    icons = ['fa-globe', 'fa-building', 'fa-briefcase', 'fa-users', 'fa-user-tag']
    unit_counts = get_unit_stats_counts()

    stats = [
        {
            'id': 'total',
            'name': 'Total',
            'order': 0,
            'count': unit_counts['active'],
            'color': 'color-zero',
            'icon': 'fa-layer-group',
        },
    ]

    for i, lvl in enumerate(levels):
        stats.append({
            'id': lvl.id,
            'name': lvl.name,
            'order': lvl.level_order,
            'count': lvl.active_units_count,
            'color': colors[i] if i < len(colors) else 'color-one',
            'icon': icons[i] if i < len(icons) else 'fa-sitemap',
        })

    result = {'level_stats': stats}
    cache.set('level_stats', result, timeout=300)
    return result


@transaction.atomic
def create_administrative_unit(*, form, actor):
    selected_boss = form.cleaned_data.get('boss')
    reassigned_from = []

    if selected_boss:
        previous_units = list(
            AdministrativeUnit.objects.select_for_update()
            .order_by('id')
            .filter(boss=selected_boss, is_active=True),
        )
        reassigned_from = [u.name for u in previous_units]

    unit = form.save(commit=False)
    unit.is_active = True
    if hasattr(unit, 'updated_by'):
        unit.updated_by = actor
    unit.save()
    invalidate_level_stats_cache()

    message = 'Unidad creada correctamente.'
    if reassigned_from:
        message += (f" El jefe fue reasignado automáticamente desde: "
                    f"{', '.join(reassigned_from)}.")
    return unit, message


@transaction.atomic
def update_administrative_unit(*, form, original_boss, actor):
    unit = form.instance
    selected_boss = form.cleaned_data.get('boss') or original_boss
    reassigned_from = []

    if selected_boss:
        previous_units = list(
            AdministrativeUnit.objects.select_for_update()
            .order_by('id')
            .filter(boss=selected_boss, is_active=True)
            .exclude(pk=unit.id),
        )
        reassigned_from = [u.name for u in previous_units]

    updated_unit = form.save(commit=False)
    if hasattr(updated_unit, 'updated_by'):
        updated_unit.updated_by = actor
    updated_unit.save()
    invalidate_level_stats_cache()

    message = 'Unidad actualizada correctamente.'
    if reassigned_from:
        message += (f" El jefe fue reasignado automáticamente"
                    f"ente desde: {', '.join(reassigned_from)}.")
    return updated_unit, message


@transaction.atomic
def change_unit_parent(*, unit, new_parent_id, actor):
    target_parent_id = (
        int(new_parent_id) if new_parent_id and str(new_parent_id).isdigit() else None
    )
    ids_to_lock = [unit.pk]
    if target_parent_id:
        if target_parent_id == unit.pk:
            raise DomainError(
                'No puedes asignar la unidad como su propio padre.',
                field='parent',
            )
        ids_to_lock.append(target_parent_id)

    # Bloqueo conjunto ordenado por ID para evitar interbloqueos en cambios cruzados
    locked_units = {
        u.pk: u
        for u in AdministrativeUnit.objects.select_for_update()
        .select_related('level')
        .filter(pk__in=ids_to_lock)
        .order_by('id')
    }
    locked_unit = locked_units[unit.pk]

    if target_parent_id:
        new_parent = locked_units.get(target_parent_id)
        if not new_parent or not new_parent.is_active:
            raise DomainError(
                'La unidad padre seleccionada no existe o no está activa.',
            )
        if new_parent.level.level_order >= locked_unit.level.level_order:
            raise DomainError(
                'El padre debe pertenecer a un nivel jerárquico superior.',
            )
        locked_unit.parent = new_parent
    else:
        locked_unit.parent = None

    if hasattr(locked_unit, 'updated_by'):
        locked_unit.updated_by = actor
    locked_unit.save()
    invalidate_level_stats_cache()
    return locked_unit


@transaction.atomic
def toggle_unit_status(*, unit, actor):
    locked_unit = AdministrativeUnit.objects.select_for_update().get(pk=unit.pk)
    locked_unit.is_active = not locked_unit.is_active
    if hasattr(locked_unit, 'updated_by'):
        locked_unit.updated_by = actor
    locked_unit.save()
    invalidate_level_stats_cache()
    return locked_unit


@transaction.atomic
def assign_unit_boss(*, unit_id, boss, keep_previous_assignment, actor):
    unit = AdministrativeUnit.objects.select_for_update().get(pk=unit_id)
    reassigned_from = []

    if boss and not keep_previous_assignment:
        previous_units = list(
            AdministrativeUnit.objects.select_for_update()
            .order_by('id')
            .filter(boss=boss, is_active=True)
            .exclude(pk=unit.pk), )
        reassigned_from = [u.name for u in previous_units]
        if previous_units:
            AdministrativeUnit.objects.filter(
                pk__in=[u.pk for u in previous_units], ).update(
                boss=None, updated_by=actor,
            )

    unit.boss = boss
    if hasattr(unit, 'updated_by'):
        unit.updated_by = actor
    unit.save()

    message = f'Jefe asignado correctamente a {unit.name}.'
    if reassigned_from:
        message += f" Reasignado automáticamente desde: {', '.join(reassigned_from)}."
    elif keep_previous_assignment and boss:
        message += ' Se mantuvieron sus asignaciones anteriores.'
    return unit, message


@transaction.atomic
def create_organizational_level(*, name, actor):
    locked_orders = set(
        OrganizationalLevel.objects.select_for_update()
        .order_by('id')
        .filter(is_active=True)
        .values_list('level_order', flat=True),
    )
    next_order = 1
    while next_order in locked_orders:
        next_order += 1

    level = OrganizationalLevel(name=name, level_order=next_order, is_active=True)
    if hasattr(level, 'updated_by'):
        level.updated_by = actor
    level.save()
    invalidate_level_stats_cache()
    return level


@transaction.atomic
def toggle_level_status(*, level, actor):
    locked_level = OrganizationalLevel.objects.select_for_update().get(pk=level.pk)
    next_status = not locked_level.is_active

    if next_status:
        conflict = (
            OrganizationalLevel.objects.select_for_update()
            .order_by('id')
            .filter(level_order=locked_level.level_order, is_active=True)
            .exclude(pk=locked_level.pk)
            .exists()
        )
        if conflict:
            raise DomainError(
                f"Conflicto: Ya existe un nivel "
                f"jerárquico #{locked_level.level_order} activo. "
                f"Desactive el anterior primero.",
            )

    locked_level.is_active = next_status
    if hasattr(locked_level, 'updated_by'):
        locked_level.updated_by = actor
    locked_level.save()
    invalidate_level_stats_cache()
    return locked_level, build_level_stats_payload()


@transaction.atomic
def soft_delete_deliverable(*, deliverable, actor):
    locked_item = Deliverable.objects.select_for_update().get(pk=deliverable.pk)
    locked_item.is_active = False
    if hasattr(locked_item, 'updated_by'):
        locked_item.updated_by = actor
    locked_item.save()
    return locked_item


def get_consolidated_unit_employee_stats(unit):
    all_unit_ids = get_descendant_unit_ids(unit)
    all_employees = Employee.objects.filter(
        area_id__in=all_unit_ids, is_active=True,
    ).exclude(employment_status__name__icontains='EX ')

    own_cond = (
        Q(institutional_data__original_dependency=unit.pk) |
        Q(institutional_data__original_dependency__isnull=True, area_id=unit.pk)
    )
    relocated_cond = (
        Q(institutional_data__original_dependency__isnull=False) &
        ~Q(institutional_data__original_dependency=F('area'))
    )

    stats = all_employees.aggregate(
        total=Count('id'),
        employees=Count(
            Case(
                When(employment_status__code='EMPLEADO', then=1),
                output_field=IntegerField(),
            ),
        ),
        workers=Count(
            Case(
                When(employment_status__code='TRABAJADOR', then=1),
                output_field=IntegerField(),
            ),
        ),
        contractors=Count(
            Case(
                When(employment_status__code='CONTRATADO', then=1),
                output_field=IntegerField(),
            ),
        ),
        own=Count(Case(When(own_cond, then=1), output_field=IntegerField())),
        relocated=Count(
            Case(When(relocated_cond, then=1), output_field=IntegerField()),
        ),
    )

    return {
        'total': stats['total'] or 0,
        'employee': stats['employees'] or 0,
        'worker': stats['workers'] or 0,
        'contractor': stats['contractors'] or 0,
        'own': stats['own'] or 0,
        'relocated': stats['relocated'] or 0,
    }


def build_unit_employees_workbook(unit, status_code='TOTAL'):
    """Construye el libro Excel con la nómina filtrada de una unidad y sus
    descendientes."""
    all_unit_ids = get_descendant_unit_ids(unit)

    employees = (
        Employee.objects.filter(area_id__in=all_unit_ids, is_active=True)
        .exclude(employment_status__name__icontains='EX ')
        .select_related(
            'person',
            'employment_status',
            'area',
            'institutional_data__original_dependency',
        )
        .prefetch_related('current_budget_line__position_item')
        .order_by('area__name', 'person__last_name')
    )

    own_cond = (
        Q(institutional_data__original_dependency=unit.pk) |
        Q(institutional_data__original_dependency__isnull=True, area_id=unit.pk)
    )

    if status_code == 'PROPIOS':
        employees = employees.filter(own_cond)
    elif status_code == 'REUBICADOS':
        employees = employees.exclude(own_cond)
    elif status_code != 'TOTAL':
        employees = employees.filter(employment_status__code=status_code)

    wb = Workbook()
    ws = wb.active
    assert ws is not None
    ws.title = status_code if status_code != 'TOTAL' else "Todos"

    headers = [
        'N°',
        'Apellidos y Nombres',
        'Cédula/Documento',
        'Dependencia Actual',
        'Dependencia Original',
        'Cargo',
        'Remuneración',
    ]
    ws.append(headers)

    header_fill = PatternFill(
        start_color="198754",
        end_color="198754",
        fill_type="solid",
    )
    header_font = Font(bold=True, color="FFFFFF", size=12)
    header_align = Alignment(horizontal="center", vertical="center")

    for col_num in range(1, len(headers) + 1):
        cell = ws.cell(row=1, column=col_num)
        cell.fill = header_fill
        cell.font = header_font
        cell.alignment = header_align

    for idx, emp in enumerate(employees, start=1):
        full_name = f"{emp.person.last_name} {emp.person.first_name}"
        document = emp.person.document_number or '-'
        current_area = emp.area.name if emp.area else '-'

        orig_area = current_area
        if (
                getattr(emp, 'institutional_data', None)
                and emp.institutional_data.original_dependency
        ):
            orig_area = emp.institutional_data.original_dependency.name

        position_name = '-'
        remuneration = '-'
        budget_line = emp.current_budget_line.first()
        if budget_line:
            if budget_line.position_item:
                position_name = budget_line.position_item.name
            if getattr(budget_line, 'remuneration', None):
                remuneration = f"${budget_line.remuneration:,.2f}"

        ws.append([
            idx,
            full_name,
            document,
            current_area,
            orig_area,
            position_name,
            remuneration,
        ])

    column_widths = [8, 40, 18, 35, 35, 35, 15]
    for i, width in enumerate(column_widths, start=1):
        ws.column_dimensions[get_column_letter(i)].width = width

    return wb
