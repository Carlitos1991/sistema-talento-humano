from datetime import date

from django.db.models import Count, Q, QuerySet

from .models import Catalog, CatalogItem, Location, SystemConfiguration, User


def get_active_system_configuration() -> SystemConfiguration | None:
    """Retorna la configuración institucional activa y vigente a la fecha."""
    current = SystemConfiguration.objects.filter(
        is_active=True,
        effective_date__lte=date.today(),
    ).order_by('-effective_date').first()

    if current is not None:
        return current

    return SystemConfiguration.objects.filter(is_active=True).order_by('-effective_date').first()


def get_latest_system_configuration() -> SystemConfiguration | None:
    """Retorna la configuración vigente o la última registrada para administración."""
    return get_active_system_configuration() or SystemConfiguration.objects.order_by('-effective_date').first()


def get_catalogs_queryset(
        query: str = '',
        show_inactive: bool = False,
        sort_field: str = 'name',
        sort_dir: str = 'asc',
) -> QuerySet[Catalog]:
    """Retorna el listado de catálogos filtrado por estado exclusivo y ordenado."""
    qs = Catalog.objects.annotate(items_count=Count('items')).filter(is_active=not show_inactive)

    clean_query = (query or '').strip()
    if clean_query:
        qs = qs.filter(Q(code__icontains=clean_query) | Q(name__icontains=clean_query))

    allowed_sort_fields = {
        'code': 'code',
        'name': 'name',
        'items_count': 'items_count',
        'is_active': 'is_active',
    }
    order_col = allowed_sort_fields.get(sort_field, 'name')
    if sort_dir == 'desc':
        order_col = f'-{order_col}'

    return qs.order_by(order_col, 'id')


def get_catalog_items(catalog: Catalog, query: str = '') -> QuerySet[CatalogItem]:
    """Retorna los ítems pertenecientes a un catálogo ordenados por código."""
    qs = CatalogItem.objects.filter(catalog=catalog).select_related('catalog').order_by('code', 'name')
    clean_query = (query or '').strip()
    if clean_query:
        qs = qs.filter(Q(code__icontains=clean_query) | Q(name__icontains=clean_query))
    return qs


def get_locations_queryset(
        level: str | None = None,
        parent_id: str | None = None,
        query: str = '',
        show_inactive: bool = False,
        sort_field: str = 'name',
        sort_dir: str = 'asc',
) -> QuerySet[Location]:
    """Retorna ubicaciones geográficas filtradas por estado exclusivo, jerarquía y ordenamiento."""
    qs = Location.objects.select_related('parent', 'parent__parent').filter(is_active=not show_inactive)
    clean_query = (query or '').strip()

    if parent_id and str(parent_id).isdigit():
        qs = qs.filter(parent_id=int(parent_id))
    elif level and level != 'all' and str(level).isdigit():
        qs = qs.filter(level=int(level))
    elif not clean_query:
        qs = qs.filter(level=1)

    if clean_query:
        qs = qs.filter(name__icontains=clean_query)

    allowed_sort_fields = {
        'name': 'name',
        'level': 'level',
        'parent': 'parent__name',
        'is_active': 'is_active',
    }
    order_col = allowed_sort_fields.get(sort_field, 'name')
    if sort_dir == 'desc':
        order_col = f'-{order_col}'

    return qs.order_by(order_col, 'id')


def get_location_stats() -> dict[str, int]:
    """Retorna conteos activos por nivel DPA en una sola consulta agregada."""
    aggregates = Location.objects.filter(is_active=True).aggregate(
        country=Count('id', filter=Q(level=1)),
        province=Count('id', filter=Q(level=2)),
        city=Count('id', filter=Q(level=3)),
        parish=Count('id', filter=Q(level=4)),
    )
    return {
        'stats_country': aggregates['country'] or 0,
        'stats_province': aggregates['province'] or 0,
        'stats_city': aggregates['city'] or 0,
        'stats_parish': aggregates['parish'] or 0,
    }


def get_active_locations_by_parent(parent_id: str | None = None) -> QuerySet[Location]:
    """Retorna ubicaciones activas para selectores en cascada."""
    if parent_id and str(parent_id).isdigit():
        return Location.objects.filter(parent_id=int(parent_id), is_active=True).order_by('name')
    return Location.objects.filter(level=1, is_active=True).order_by('name')


def get_user_with_person(user_id: int) -> User | None:
    """Obtiene el usuario con su perfil Person precargado."""
    return User.objects.select_related('person').filter(pk=user_id).first()


def get_location_by_id(location_id: str | int | None) -> Location | None:
    """Retorna una ubicación geográfica por su clave primaria."""
    if location_id and str(location_id).isdigit():
        return Location.objects.filter(pk=int(location_id)).first()
    return None


def get_active_locations_by_level(level: int) -> QuerySet[Location]:
    """Retorna ubicaciones activas pertenecientes a un nivel DPA específico."""
    return Location.objects.filter(level=level, is_active=True).order_by('name')
