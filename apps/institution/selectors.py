from collections import deque
from django.db.models import Q, Count, IntegerField, Max
from django.db.models.functions import Length, Cast

from employee.models import Employee
from .models import (
    AdministrativeUnit,
    OrganizationalLevel,
    Deliverable,
    InstitutionOrganigram,
)


def get_descendant_unit_ids(unit):
    """Obtiene iterativamente el ID de la unidad y sus subdependencias activas por nivel."""
    unit_id = getattr(unit, 'pk', unit)
    descendants = [unit_id]
    visited = {unit_id}
    current_level_ids = [unit_id]

    while current_level_ids:
        children_ids = list(
            AdministrativeUnit.objects.filter(
                parent_id__in=current_level_ids,
                is_active=True,
            ).values_list('id', flat=True)
        )
        next_level_ids = [cid for cid in children_ids if cid not in visited]
        if not next_level_ids:
            break
        visited.update(next_level_ids)
        descendants.extend(next_level_ids)
        current_level_ids = next_level_ids

    return descendants


def get_unit_boss_detail_data(unit):
    if not unit.boss:
        return None
    position = ''
    cb = unit.boss.current_budget_line.select_related('position_item').first()
    if cb and getattr(cb, 'position_item', None):
        position = cb.position_item.name

    return {
        'id': unit.boss.id,
        'text': f"{unit.boss.person.first_name} {unit.boss.person.last_name}",
        'person_id': unit.boss.person.id,
        'photo_url': unit.boss.person.photo.url if getattr(unit.boss.person, 'photo', None) else '',
        'position': position,
    }


def get_unit_queryset(q=None, show_inactive=False, parent_id=None, root_only=False):
    qs = (
        AdministrativeUnit.objects.select_related('level', 'parent', 'boss__person')
        .annotate(
            code_len=Length('code'),
            children_count=Count('children', filter=Q(children__is_active=True)),
        )
        .order_by('level__level_order', 'code_len', 'code', 'name')
    )
    qs = qs.filter(is_active=not bool(show_inactive))

    if q:
        qs = qs.filter(Q(name__icontains=q) | Q(code__icontains=q))
    elif parent_id:
        qs = qs.filter(parent_id=parent_id)
    elif root_only:
        qs = qs.filter(level__level_order=1)

    return qs


def get_unit_by_pk(pk, active_only=False):
    filters = {'pk': pk}
    if active_only:
        filters['is_active'] = True
    return AdministrativeUnit.objects.select_related('level', 'parent', 'boss__person').get(**filters)


def get_unit_stats_counts():
    return {
        'total': AdministrativeUnit.objects.count(),
        'active': AdministrativeUnit.objects.filter(is_active=True).count(),
        'inactive': AdministrativeUnit.objects.filter(is_active=False).count(),
    }


def get_reassigned_unit_names_for_boss(boss, exclude_unit_id=None):
    if not boss:
        return []
    qs = AdministrativeUnit.objects.filter(boss=boss, is_active=True)
    if exclude_unit_id:
        qs = qs.exclude(pk=exclude_unit_id)
    return list(qs.order_by('name').values_list('name', flat=True))


def get_unit_detail_children(unit):
    return (
        AdministrativeUnit.objects.filter(parent=unit, is_active=True)
        .select_related('level')
        .order_by('code', 'name')
    )


def get_unit_active_employees(unit_ids):
    return (
        Employee.objects.filter(area_id__in=unit_ids, is_active=True)
        .exclude(employment_status__name__icontains='EX ')
        .select_related(
            'person',
            'employment_status',
            'area',
            'institutional_data__original_dependency',
        )
        .prefetch_related('current_budget_line__position_item')
        .order_by('area__name', 'person__last_name', 'person__first_name')
    )


def get_unit_deliverables(unit):
    return Deliverable.objects.filter(unit=unit, is_active=True).order_by('-created_at', 'name')


def get_levels_queryset(q=None, show_inactive=False, sort_field=None, sort_dir=None):
    qs = OrganizationalLevel.objects.filter(is_active=not bool(show_inactive))
    if q:
        qs = qs.filter(name__icontains=q)

    allowed_sort_fields = {
        'level_order': 'level_order',
        'name': 'name',
        'is_active': 'is_active',
    }
    order_field = allowed_sort_fields.get(sort_field, 'level_order')
    if sort_dir == 'desc':
        order_field = f'-{order_field}'

    return qs.order_by(order_field, 'pk')


def get_level_counts():
    return {
        'total': OrganizationalLevel.objects.count(),
        'active': OrganizationalLevel.objects.filter(is_active=True).count(),
        'inactive': OrganizationalLevel.objects.filter(is_active=False).count(),
    }


def get_active_levels_for_stats(limit=5):
    return (
        OrganizationalLevel.objects.filter(is_active=True)
        .annotate(active_units_count=Count('units', filter=Q(units__is_active=True)))
        .order_by('level_order')[:limit]
    )


def get_parent_candidates(level_id, direct_parent_only=False):
    current_level = OrganizationalLevel.objects.get(pk=level_id)
    if current_level.level_order <= 1:
        return AdministrativeUnit.objects.none()

    if direct_parent_only:
        filters = {'level__level_order': current_level.level_order - 1, 'is_active': True}
    else:
        filters = {'level__level_order__lt': current_level.level_order, 'is_active': True}

    return (
        AdministrativeUnit.objects.filter(**filters)
        .select_related('level')
        .order_by('level__level_order', 'name')
    )


def search_active_employees(term='', page=1, page_size=20):
    qs = Employee.objects.filter(is_active=True).select_related('person')
    if term:
        qs = qs.filter(
            Q(person__first_name__icontains=term)
            | Q(person__last_name__icontains=term)
            | Q(person__document_number__icontains=term)
        )
    start = (page - 1) * page_size
    items = list(
        qs.order_by('person__last_name', 'person__first_name', 'pk')[start:start + page_size + 1]
    )
    has_more = len(items) > page_size
    return items[:page_size], has_more


def get_administrative_children_candidates(parent_id=None, term=''):
    filters = {'is_active': True}
    if parent_id:
        filters['parent_id'] = parent_id
    elif not term:
        filters['parent__isnull'] = True

    qs = AdministrativeUnit.objects.filter(**filters).order_by('name')
    if term:
        qs = qs.filter(Q(name__icontains=term) | Q(code__icontains=term))
    return list(qs[:50])


def get_suggested_next_code(parent_id=None):
    if parent_id and str(parent_id) not in ('null', 'undefined', ''):
        parent = AdministrativeUnit.objects.select_related('level').get(pk=int(parent_id))
        parent_code = parent.code or '0'
        sibling_codes = AdministrativeUnit.objects.filter(parent=parent).values_list('code', flat=True)
        max_suffix = 0
        prefix = f'{parent_code}.'
        for c in sibling_codes:
            if c and c.startswith(prefix):
                tail = c[len(prefix):]
                if tail.isdigit():
                    max_suffix = max(max_suffix, int(tail))
        next_code = f'{parent_code}.{max_suffix + 1}'
        next_lvl = OrganizationalLevel.objects.filter(level_order=parent.level.level_order + 1, is_active=True).first()
        return next_code, next_lvl.id if next_lvl else None

    max_code_root = (
        AdministrativeUnit.objects.filter(parent__isnull=True, code__regex=r'^\d+$')
        .annotate(code_int=Cast('code', output_field=IntegerField()))
        .aggregate(max_val=Max('code_int'))['max_val']
    )
    next_code = str((max_code_root or 0) + 1)
    first_lvl = OrganizationalLevel.objects.filter(level_order=1, is_active=True).first()
    return next_code, first_lvl.id if first_lvl else None


def get_latest_organigram():
    return (
        InstitutionOrganigram.objects.filter(image__isnull=False)
        .exclude(image='')
        .order_by('-uploaded_at')
        .first()
    )


def get_root_active_units():
    return (
        AdministrativeUnit.objects.filter(level__level_order=1, is_active=True)
        .select_related('level')
        .order_by('code', 'name')
    )
