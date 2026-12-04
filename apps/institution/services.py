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
    InstitutionOrganigram,
)
from .selectors import (
    get_descendant_unit_ids,
    get_reassigned_unit_names_for_boss,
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

    stats = [{
        'id': 'total',
        'name': 'Total',
        'order': 0,
        'count': unit_counts['active'],
        'color': 'color-zero',
        'icon': 'fa-layer-group'
    }]

    for i, lvl in enumerate(levels):
        stats.append({
            'id': lvl.id,
            'name': lvl.name,
            'order': lvl.level_order,
            'count': AdministrativeUnit.objects.filter(level=lvl, is_active=True).count(),
            'color': colors[i] if i < len(colors) else 'color-one',
            'icon': icons[i] if i < len(icons) else 'fa-sitemap'
        })

    result = {'level_stats': stats}
    cache.set('level_stats', result, timeout=300)
    return result


@transaction.atomic
def create_administrative_unit(*, form, actor):
    selected_boss = form.cleaned_data.get('boss')
    reassigned_from = get_reassigned_unit_names_for_boss(selected_boss)

    # Bloqueo ordenado para evitar condiciones de carrera en reasignación de jefatura
    if selected_boss:
        list(AdministrativeUnit.objects.select_for_update().order_by('id').filter(boss=selected_boss, is_active=True))

    unit = form.save(commit=False)
    unit.is_active = True
    if hasattr(unit, 'updated_by'):
        unit.updated_by = actor
    unit.save()
    invalidate_level_stats_cache()

    message = 'Unidad creada correctamente.'
    if reassigned_from:
        message += f" El jefe fue reasignado automáticamente desde: {', '.join(reassigned_from)}."
    return unit, message


@transaction.atomic
def update_administrative_unit(*, form, original_boss, actor):
    unit = form.instance
    selected_boss = form.cleaned_data.get('boss') or original_boss
    reassigned_from = get_reassigned_unit_names_for_boss(selected_boss, exclude_unit_id=unit.id)

    if selected_boss:
        list(AdministrativeUnit.objects.select_for_update().order_by('id').filter(boss=selected_boss, is_active=True))

    updated_unit = form.save(commit=False)
    if hasattr(updated_unit, 'updated_by'):
        updated_unit.updated_by = actor
    updated_unit.save()
    invalidate_level_stats_cache()

    message = 'Unidad actualizada correctamente.'
    if reassigned_from:
        message += f" El jefe fue reasignado automáticamente desde: {', '.join(reassigned_from)}."
    return updated_unit, message


@transaction.atomic
def change_unit_parent(*, unit, new_parent_id, actor):
    locked_unit = AdministrativeUnit.objects.select_for_update().select_related('level').get(pk=unit.pk)

    if new_parent_id and str(new_parent_id).isdigit():
        new_parent = (
            AdministrativeUnit.objects.select_for_update()
            .select_related('level')
            .filter(pk=int(new_parent_id), is_active=True)
            .first()
        )
        if not new_parent:
            raise DomainError('La unidad padre seleccionada no existe o no está activa.', field='parent')

        if new_parent.id == locked_unit.id:
            raise DomainError('No puedes asignar la unidad como su propio padre.', field='parent')

        if new_parent.level.level_order >= locked_unit.level.level_order:
            raise DomainError('El padre debe pertenecer a un nivel jerárquico superior.', field='parent')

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
def assign_unit_boss(*, form, actor):
    unit = AdministrativeUnit.objects.select_for_update().get(pk=form.instance.pk)
    selected_boss = form.cleaned_data.get('boss')
    keep_previous_assignment = form.cleaned_data.get('keep_previous_assignment', False)
    reassigned_from = []

    if not keep_previous_assignment:
        reassigned_from = get_reassigned_unit_names_for_boss(selected_boss, exclude_unit_id=unit.id)

    if selected_boss:
        list(AdministrativeUnit.objects.select_for_update().order_by('id').filter(boss=selected_boss, is_active=True))

    updated_unit = form.save(commit=False)
    if hasattr(updated_unit, 'updated_by'):
        updated_unit.updated_by = actor
    updated_unit.save(allow_multiple_boss_units=keep_previous_assignment)

    message = f'Jefe asignado correctamente a {updated_unit.name}.'
    if reassigned_from:
        message += f" Reasignado automáticamente desde: {', '.join(reassigned_from)}."
    elif keep_previous_assignment and selected_boss:
        message += ' Se mantuvieron sus asignaciones anteriores.'
    return updated_unit, message


@transaction.atomic
def create_organizational_level(*, form, actor):
    locked_orders = set(
        OrganizationalLevel.objects.select_for_update()
        .order_by('id')
        .filter(is_active=True)
        .values_list('level_order', flat=True)
    )
    next_order = 1
    while next_order in locked_orders:
        next_order += 1

    level = form.save(commit=False)
    level.level_order = next_order
    level.is_active = True
    if hasattr(level, 'updated_by'):
        level.updated_by = actor
    level.save()
    invalidate_level_stats_cache()
    return level


@transaction.atomic
def update_organizational_level(*, form, actor):
    level = form.save(commit=False)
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
                f"Conflicto: Ya existe un nivel jerárquico #{locked_level.level_order} activo. Desactive el anterior primero."
            )

    locked_level.is_active = next_status
    if hasattr(locked_level, 'updated_by'):
        locked_level.updated_by = actor
    locked_level.save()
    invalidate_level_stats_cache()
    return locked_level, build_level_stats_payload()


@transaction.atomic
def save_deliverable(*, form, unit_id, actor):
    deliverable = form.save(commit=False)
    deliverable.unit_id = unit_id
    if hasattr(deliverable, 'updated_by'):
        deliverable.updated_by = actor
    deliverable.save()
    return deliverable


@transaction.atomic
def soft_delete_deliverable(*, deliverable, actor):
    locked_item = Deliverable.objects.select_for_update().get(pk=deliverable.pk)
    locked_item.is_active = False
    if hasattr(locked_item, 'updated_by'):
        locked_item.updated_by = actor
    locked_item.save()
    return locked_item


@transaction.atomic
def save_organigram(*, form, actor):
    organigram = form.save(commit=False)
    organigram.updated_by = actor
    organigram.save()
    return organigram


def get_consolidated_unit_employee_stats(unit):
    """Calcula estadísticas consolidadas de personal de la unidad y sus subdependencias."""
    all_unit_ids = get_descendant_unit_ids(unit)
    all_employees = Employee.objects.filter(
        area_id__in=all_unit_ids, is_active=True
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
        empleados=Count(Case(When(employment_status__code='EMPLEADO', then=1), output_field=IntegerField())),
        trabajadores=Count(Case(When(employment_status__code='TRABAJADOR', then=1), output_field=IntegerField())),
        contratados=Count(Case(When(employment_status__code='CONTRATADO', then=1), output_field=IntegerField())),
        propios=Count(Case(When(own_cond, then=1), output_field=IntegerField())),
        reubicados=Count(Case(When(relocated_cond, then=1), output_field=IntegerField())),
    )

    return {
        'total': stats['total'] or 0,
        'empleado': stats['empleados'] or 0,
        'trabajador': stats['trabajadores'] or 0,
        'contratado': stats['contratados'] or 0,
        'propios': stats['propios'] or 0,
        'reubicados': stats['reubicados'] or 0,
    }


def build_unit_employees_workbook(unit, status_code='TOTAL'):
    """Construye el libro Excel con la nómina filtrada de una unidad y sus descendientes."""
    all_unit_ids = get_descendant_unit_ids(unit)

    employees = Employee.objects.filter(
        area_id__in=all_unit_ids, is_active=True
    ).exclude(
        employment_status__name__icontains='EX '
    ).select_related(
        'person',
        'employment_status',
        'area',
        'institutional_data__original_dependency'
    ).prefetch_related(
        'current_budget_line__position_item'
    ).order_by('area__name', 'person__last_name')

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
    ws.title = status_code if status_code != 'TOTAL' else "Todos"

    headers = [
        'N°', 'Apellidos y Nombres', 'Cédula/Documento', 'Dependencia Actual',
        'Dependencia Original', 'Cargo', 'Remuneración'
    ]
    ws.append(headers)

    header_fill = PatternFill(start_color="198754", end_color="198754", fill_type="solid")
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
        if getattr(emp, 'institutional_data', None) and emp.institutional_data.original_dependency:
            orig_area = emp.institutional_data.original_dependency.name

        cargo = '-'
        remuneracion = '-'
        budget_line = emp.current_budget_line.first()
        if budget_line:
            if budget_line.position_item:
                cargo = budget_line.position_item.name
            if getattr(budget_line, 'remuneration', None):
                remuneracion = f"${budget_line.remuneration:,.2f}"

        ws.append([idx, full_name, document, current_area, orig_area, cargo, remuneracion])

    column_widths = [8, 40, 18, 35, 35, 35, 15]
    for i, width in enumerate(column_widths, start=1):
        ws.column_dimensions[get_column_letter(i)].width = width

    return wb
