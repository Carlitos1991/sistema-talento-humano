from django.db.models import Q

from budget.models import BudgetLine
from institution.models import AdministrativeUnit


def search_administrative_units(query: str, page: int = 1, page_size: int = 20):
    qs = AdministrativeUnit.objects.select_related('level').filter(is_active=True)
    if query:
        qs = qs.filter(name__icontains=query)
    qs = qs.order_by('name')

    start = (page - 1) * page_size
    end = start + page_size
    items = list(qs[start:end + 1])
    has_more = len(items) > page_size
    return items[:page_size], has_more


def search_budget_lines(query: str, page: int = 1, page_size: int = 20):
    qs = BudgetLine.objects.select_related('position_item').all()
    if query:
        qs = qs.filter(
            Q(number_individual__icontains=query)
            | Q(code__icontains=query)
            | Q(position_item__name__icontains=query)
        )
    qs = qs.order_by('number_individual')

    start = (page - 1) * page_size
    end = start + page_size
    items = list(qs[start:end + 1])
    has_more = len(items) > page_size
    return items[:page_size], has_more
